/* Windows: то же, что shim.c для Linux. Внедрять код в чужой процесс не нужно: SDL3 сама загружает эту DLL,
 * потому что IDE задаёт переменную SDL3_DYNAMIC_API (штатный способ подменить функции SDL). Делает три вещи:
 *  1) окно игры сразу создаётся внутри окна LoveIDE;
 *  2) до кода игры запускается bridge.lua — мост отладки. Файлы игры не меняются;
 *  3) держит связь с IDE через именованный канал. */
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "win.h"

/* ---- Lua: берём из той же DLL, из которой её берёт love.exe ---- */
typedef struct lua_State lua_State;
typedef int (*lua_CFunction)(lua_State *);
static struct {
    void (*openlibs)(lua_State *);
    int (*loadbuffer)(lua_State *, const char *, size_t, const char *);
    int (*pcall)(lua_State *, int, int, int);
    void (*createtable)(lua_State *, int, int);
    void (*pushcclosure)(lua_State *, lua_CFunction, int);
    void (*setfield)(lua_State *, int, const char *);
    void (*pushboolean)(lua_State *, int);
    void (*pushnil)(lua_State *);
    void (*pushlstring)(lua_State *, const char *, size_t);
    const char *(*tolstring)(lua_State *, int, size_t *);
    void (*settop)(lua_State *, int);
} lua;

static wchar_t *bridge_path;
static HWND parent, game;
static HANDLE out_h;
static volatile LONG main_state_done;

static void die(void) { TerminateProcess(GetCurrentProcess(), 0); }
static void say(const char *s) { DWORD n; WriteFile(GetStdHandle(STD_ERROR_HANDLE), s, (DWORD)strlen(s), &n, NULL); }

static wchar_t *env(const wchar_t *name) {
    DWORD n = GetEnvironmentVariableW(name, NULL, 0);
    wchar_t *s = n ? malloc(n * sizeof *s) : NULL;
    if (s) GetEnvironmentVariableW(name, s, n);
    /* программы, которые запустит сама игра, трогать не нужно */
    SetEnvironmentVariableW(name, NULL);
    return s;
}

/* ---- связь с IDE ---- */
static HANDLE pipe_h = INVALID_HANDLE_VALUE;
static CRITICAL_SECTION lock;
static char *in_buf;
static size_t in_len, in_cap;

static bool pipe_io(bool write, void *data, DWORD n, DWORD *done, HANDLE ev) {
    OVERLAPPED o = {.hEvent = ev};
    BOOL ok = write ? WriteFile(pipe_h, data, n, NULL, &o) : ReadFile(pipe_h, data, n, NULL, &o);
    if (!ok && GetLastError() != ERROR_IO_PENDING) return false;
    return GetOverlappedResult(pipe_h, &o, done, TRUE);
}
/* Читает команды. IDE закрылась или упала — игра закрывается тоже, даже если зависла в цикле. */
static DWORD WINAPI reader(void *unused) {
    (void)unused;
    static char b[65536];
    HANDLE ev = CreateEventW(NULL, TRUE, FALSE, NULL);
    for (;;) {
        DWORD k = 0;
        if (!pipe_io(false, b, sizeof b, &k, ev)) die();
        EnterCriticalSection(&lock);
        if (in_len + k > in_cap) {
            size_t cap = (in_len + k) * 2;
            char *p = realloc(in_buf, cap);
            if (!p) die();
            in_buf = p; in_cap = cap;
        }
        memcpy(in_buf + in_len, b, k);
        in_len += k;
        LeaveCriticalSection(&lock);
    }
}
static int l_send(lua_State *L) {
    size_t n;
    const char *d = lua.tolstring(L, 1, &n);
    bool ok = d && pipe_h != INVALID_HANDLE_VALUE;
    while (ok && n) {
        DWORD k = 0;
        ok = pipe_io(true, (void *)d, n > 65536 ? 65536 : (DWORD)n, &k, out_h);
        d += k; n -= k;
    }
    lua.pushboolean(L, ok);
    return 1;
}
/* "" — пока пусто, nil — IDE закрыта */
static int l_recv(lua_State *L) {
    if (pipe_h == INVALID_HANDLE_VALUE) { lua.pushnil(L); return 1; }
    char *b = NULL;
    size_t n = 0;
    EnterCriticalSection(&lock);
    if (in_len) { b = in_buf; n = in_len; in_buf = NULL; in_len = in_cap = 0; }
    LeaveCriticalSection(&lock);
    lua.pushlstring(L, b ? b : "", n);
    free(b);
    return 1;
}
static int l_exit(lua_State *L) { (void)L; die(); return 0; }
/* io.open в Windows не понимает русские буквы в пути, поэтому снимки экрана записываем сами */
static int l_write(lua_State *L) {
    size_t n;
    const char *path = lua.tolstring(L, 1, NULL), *d = lua.tolstring(L, 2, &n);
    wchar_t w[2048];
    DWORD k = 0;
    bool ok = false;
    if (path && d && MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 2048)) {
        HANDLE f = CreateFileW(w, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
        if (f != INVALID_HANDLE_VALUE) { ok = WriteFile(f, d, (DWORD)n, &k, NULL) && k == n; CloseHandle(f); }
    }
    lua.pushboolean(L, ok);
    return 1;
}

static char *read_file(const wchar_t *path, DWORD *n) {
    HANDLE f = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (f == INVALID_HANDLE_VALUE) return NULL;
    DWORD size = GetFileSize(f, NULL);
    char *b = malloc(size + 1);
    if (b && !ReadFile(f, b, size, n, NULL)) { free(b); b = NULL; }
    CloseHandle(f);
    return b;
}
static void openlibs(lua_State *L) {
    lua.openlibs(L);
    if (!bridge_path || InterlockedExchange(&main_state_done, 1)) return;
    /* строчной буферизации в Windows нет: без этого вывод игры пришёл бы в консоль IDE только в конце */
    static const char prep[] = "io.stdout:setvbuf('no') io.stderr:setvbuf('no')";
    if (lua.loadbuffer(L, prep, sizeof prep - 1, "=LoveIDE") || lua.pcall(L, 0, 0, 0)) lua.settop(L, 0);
    DWORD n = 0;
    char *src = read_file(bridge_path, &n);
    if (!src) { say("[LoveIDE] не найден bridge.lua\n"); return; }
    int bad = lua.loadbuffer(L, src, n, "@bridge.lua");
    free(src);
    if (!bad) {
        static const struct { const char *name; lua_CFunction f; } F[] = {{"send", l_send}, {"recv", l_recv}, {"exit", l_exit}, {"write", l_write}};
        lua.createtable(L, 0, 5);
        for (size_t i = 0; i < sizeof F / sizeof *F; i++) { lua.pushcclosure(L, F[i].f, 0); lua.setfield(L, -2, F[i].name); }
        lua.pushboolean(L, parent != NULL); lua.setfield(L, -2, "embedded");
        bad = lua.pcall(L, 1, 0, 0);
    }
    if (!bad) return;
    say("[LoveIDE] мост отладки не запустился: ");
    const char *e = lua.tolstring(L, -1, NULL);
    say(e ? e : "?"); say("\n");
    lua.settop(L, 0);
}

/* Подменить функцию name в таблице импорта модуля. dll — имя библиотеки, из которой она взята. */
static void *patch_import(HMODULE m, const char *name, void *to, const char **dll) {
    char *base = (char *)m;
    IMAGE_NT_HEADERS *nt = (IMAGE_NT_HEADERS *)(base + ((IMAGE_DOS_HEADER *)base)->e_lfanew);
    IMAGE_DATA_DIRECTORY dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
    if (!dir.VirtualAddress) return NULL;
    for (IMAGE_IMPORT_DESCRIPTOR *d = (void *)(base + dir.VirtualAddress); d->Name; d++) {
        if (!d->OriginalFirstThunk) continue;
        IMAGE_THUNK_DATA *n = (void *)(base + d->OriginalFirstThunk), *f = (void *)(base + d->FirstThunk);
        for (; n->u1.AddressOfData; n++, f++) {
            if (IMAGE_SNAP_BY_ORDINAL(n->u1.Ordinal)) continue;
            if (strcmp((char *)((IMAGE_IMPORT_BY_NAME *)(base + n->u1.AddressOfData))->Name, name)) continue;
            DWORD old;
            void *was = (void *)f->u1.Function;
            if (!VirtualProtect(&f->u1.Function, sizeof(void *), PAGE_READWRITE, &old)) return NULL;
            f->u1.Function = (ULONG_PTR)to;
            VirtualProtect(&f->u1.Function, sizeof(void *), old, &old);
            if (dll) *dll = base + d->Name;
            return was;
        }
    }
    return NULL;
}

/* ---- окно ---- */
typedef struct SDL_Window SDL_Window;
#define FLAG_FULLSCREEN 0x1ULL
#define FLAG_HIDDEN 0x8ULL
#define FLAG_BORDERLESS 0x10ULL
#define FLAG_MAXIMIZED 0x80ULL
/* Номера функций в таблице SDL3. Порядок в SDL_dynapi_procs.h закреплён навсегда («THE ORDER IS ABI LAW»). */
enum { CREATE = 126, POINTER = 438, PROPS = 555, MAXIMIZE = 641, MINIMIZE = 647, RAISE = 691, FULLSCREEN = 876,
       BORDERED = 874, POSITION = 888, RESIZABLE = 890, SHOW = 908, NEEDED = 909 };
static SDL_Window *(*create_window)(const char *, int, int, uint64_t);
static uint32_t (*get_props)(SDL_Window *);
static void *(*get_pointer)(uint32_t, const char *, void *);
static bool (*show_window)(SDL_Window *);

static WNDPROC sdl_proc;
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
    switch (m) {
    case WM_STYLECHANGING:               /* SDL считает окно обычным и возвращает ему рамку */
        if ((int)w == GWL_STYLE) { STYLESTRUCT *s = (STYLESTRUCT *)l; s->styleNew = (s->styleNew & WS_VISIBLE) | WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN; }
        return 0;
    case WM_WINDOWPOSCHANGING:           /* место окна задаёт IDE (это вызов из другого процесса), а не игра */
        if (!InSendMessage()) ((WINDOWPOS *)l)->flags |= SWP_NOMOVE | SWP_NOZORDER;
        break;
    case WM_SIZE:
        PostMessageW(parent, NEST_SIZE, (WPARAM)h, l);
        break;
    case WM_LBUTTONDOWN: case WM_RBUTTONDOWN: case WM_MBUTTONDOWN: case WM_XBUTTONDOWN:
        /* щелчок по вложенному окну сам по себе клавиатуру не переключает */
        if (GetFocus() != h) { SetFocus(h); PostMessageW(parent, NEST_FOCUS, 0, 0); }
        break;
    case WM_NCDESTROY:
        SetWindowLongPtrW(h, GWLP_WNDPROC, (LONG_PTR)sdl_proc);
        if (game == h) game = NULL;
        PostMessageW(parent, NEST_GONE, (WPARAM)h, 0);
        break;
    }
    return CallWindowProcW(sdl_proc, h, m, w, l);
}
/* SDL узнаёт, что игра активна, сравнивая своё окно с окном переднего плана. Для вложенного окна это всегда IDE. */
static HWND WINAPI foreground(void) {
    HWND f = GetForegroundWindow();
    return game && GetFocus() == game && f == GetAncestor(game, GA_ROOT) ? game : f;
}
static SDL_Window *my_create(const char *title, int w, int h, uint64_t flags) {
    SDL_Window *win = create_window(title, w, h, (flags | FLAG_HIDDEN | FLAG_BORDERLESS) & ~(FLAG_FULLSCREEN | FLAG_MAXIMIZED));
    if (!win) return win;
    HWND hw = get_pointer(get_props(win), "SDL.window.win32.hwnd", NULL);
    if (hw) {
        RECT r;
        GetClientRect(hw, &r);
        SetWindowLongPtrW(hw, GWL_STYLE, WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN);
        if (SetParent(hw, parent)) {
            SetWindowPos(hw, HWND_TOP, 0, 0, r.right, r.bottom, SWP_FRAMECHANGED | SWP_NOACTIVATE);
            game = hw;
            sdl_proc = (WNDPROC)SetWindowLongPtrW(hw, GWLP_WNDPROC, (LONG_PTR)proc);
            PostMessageW(parent, NEST_CHILD, (WPARAM)hw, MAKELPARAM(r.right, r.bottom));
        } else say("[LoveIDE] окно игры не удалось вложить в окно IDE\n");
    }
    if (!(flags & FLAG_HIDDEN)) show_window(win);
    return win;
}
/* окно внутри IDE не управляется игрой: полный экран делает сама IDE */
static bool skip1(SDL_Window *w) { (void)w; return true; }
static bool skip2(SDL_Window *w, bool on) { (void)w; (void)on; return true; }
static bool skip3(SDL_Window *w, int x, int y) { (void)w; (void)x; (void)y; return true; }

static void start(HMODULE sdl) {
    wchar_t *s;
    bridge_path = env(L"LOVEIDE_BRIDGE");
    if ((s = env(L"LOVEIDE_PARENT"))) { parent = (HWND)(ULONG_PTR)_wcstoui64(s, NULL, 0); free(s); }
    if ((s = env(L"LOVEIDE_SOCK"))) {
        InitializeCriticalSection(&lock);
        out_h = CreateEventW(NULL, TRUE, FALSE, NULL);
        for (int i = 0; i < 20 && pipe_h == INVALID_HANDLE_VALUE; i++) {
            pipe_h = CreateFileW(s, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, NULL);
            if (pipe_h == INVALID_HANDLE_VALUE && (GetLastError() != ERROR_PIPE_BUSY || !WaitNamedPipeW(s, 200))) Sleep(20);
        }
        if (pipe_h != INVALID_HANDLE_VALUE) CloseHandle(CreateThread(NULL, 0, reader, NULL, 0, NULL));
        else say("[LoveIDE] нет связи с IDE\n");
        free(s);
    }
    free(env(L"SDL3_DYNAMIC_API"));

    const char *dll = NULL;
    lua.openlibs = patch_import(GetModuleHandleW(NULL), "luaL_openlibs", (void *)openlibs, &dll);
    HMODULE m = dll ? GetModuleHandleA(dll) : NULL;
    if (m) {
#define GET(field, name) lua.field = (void *)GetProcAddress(m, name)
        GET(loadbuffer, "luaL_loadbuffer"); GET(pcall, "lua_pcall"); GET(createtable, "lua_createtable");
        GET(pushcclosure, "lua_pushcclosure"); GET(setfield, "lua_setfield"); GET(pushboolean, "lua_pushboolean");
        GET(pushnil, "lua_pushnil"); GET(pushlstring, "lua_pushlstring"); GET(tolstring, "lua_tolstring"); GET(settop, "lua_settop");
    }
    if (!m || !lua.loadbuffer || !lua.pcall) { bridge_path = NULL; say("[LoveIDE] этот движок устроен иначе, отладка не работает\n"); }
    if (parent) {
        match_dpi(parent);
        patch_import(sdl, "GetForegroundWindow", (void *)foreground, NULL);
    }
}

__declspec(dllexport) int32_t __cdecl SDL_DYNAPI_entry(uint32_t version, void *table, uint32_t size) {
    HMODULE sdl = GetModuleHandleW(L"SDL3.dll");
    int32_t (*real)(uint32_t, void *, uint32_t) = sdl ? (void *)GetProcAddress(sdl, "SDL_DYNAPI_entry") : NULL;
    if (!real || real(version, table, size) < 0) return -1;
    void **t = table;
    if (size < NEEDED * sizeof *t) { say("[LoveIDE] SDL слишком старая\n"); return 0; }
    start(sdl);
    if (parent && version == 2) {
        create_window = t[CREATE]; get_props = t[PROPS]; get_pointer = t[POINTER]; show_window = t[SHOW];
        t[CREATE] = (void *)my_create;
        t[MAXIMIZE] = t[MINIMIZE] = t[RAISE] = (void *)skip1;
        t[FULLSCREEN] = t[BORDERED] = t[RESIZABLE] = (void *)skip2;
        t[POSITION] = (void *)skip3;
    }
    return 0;
}
