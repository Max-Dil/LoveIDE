/* Подгружается в процесс LÖVE через LD_PRELOAD. Делает две вещи:
 *  1) окно игры сразу создаётся внутри окна LoveIDE (без мелькания отдельным окном);
 *  2) до кода игры запускается bridge.lua — мост отладки. Файлы игры не меняются. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

typedef struct lua_State lua_State;
typedef int (*lua_CFunction)(lua_State *);
extern int luaL_loadfile(lua_State *, const char *);
extern int lua_pcall(lua_State *, int, int, int);
extern void lua_createtable(lua_State *, int, int);
extern void lua_pushcclosure(lua_State *, lua_CFunction, int);
extern void lua_setfield(lua_State *, int, const char *);
extern void lua_pushboolean(lua_State *, int);
extern void lua_pushnil(lua_State *);
extern void lua_pushlstring(lua_State *, const char *, size_t);
extern const char *lua_tolstring(lua_State *, int, size_t *);
extern void lua_settop(lua_State *, int);
#pragma weak luaL_loadfile
#pragma weak lua_pcall
#pragma weak lua_createtable
#pragma weak lua_pushcclosure
#pragma weak lua_setfield
#pragma weak lua_pushboolean
#pragma weak lua_pushnil
#pragma weak lua_pushlstring
#pragma weak lua_tolstring
#pragma weak lua_settop

static char *bridge_path;
static unsigned long parent_xid;
static int sock = -1;
static int main_state_done;

/* IDE закрылась или упала — игра закрывается тоже, даже если зависла в цикле или ждёт видеокарту */
static void *watch(void *fd) {
    struct pollfd p = {(int)(intptr_t)fd, POLLRDHUP, 0};
    for (;;) {
        int n = poll(&p, 1, -1);
        if (n > 0 && (p.revents & (POLLRDHUP | POLLHUP | POLLERR | POLLNVAL))) _exit(0);
        if (n < 0 && errno != EINTR) return NULL;
    }
}

__attribute__((constructor)) static void init(void) {
    const char *b = getenv("LOVEIDE_BRIDGE"), *p = getenv("LOVEIDE_PARENT"), *s = getenv("LOVEIDE_SOCK");
    if (b) bridge_path = strdup(b);
    if (p) parent_xid = strtoul(p, NULL, 0);
    if (s && *s) {
        struct sockaddr_un a = {.sun_family = AF_UNIX};
        strncpy(a.sun_path, s, sizeof a.sun_path - 1);
        sock = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
        if (sock >= 0 && connect(sock, (struct sockaddr *)&a, sizeof a) != 0) { close(sock); sock = -1; }
        pthread_t t;
        if (sock >= 0 && pthread_create(&t, NULL, watch, (void *)(intptr_t)sock) == 0) pthread_detach(t);
    }
    /* программы, которые запустит сама игра, трогать не нужно */
    unsetenv("LD_PRELOAD");
    unsetenv("LOVEIDE_BRIDGE");
    unsetenv("LOVEIDE_PARENT");
    unsetenv("LOVEIDE_SOCK");
    setvbuf(stdout, NULL, _IOLBF, 0);
}

/* ---- связь с IDE ---- */
static int l_send(lua_State *L) {
    size_t n;
    const char *d = lua_tolstring(L, 1, &n);
    if (!d || sock < 0) { lua_pushboolean(L, 0); return 1; }
    while (n) {
        ssize_t k = send(sock, d, n, MSG_NOSIGNAL);
        if (k < 0) {
            if (errno == EINTR) continue;
            sock = -1;
            lua_pushboolean(L, 0);
            return 1;
        }
        d += k; n -= (size_t)k;
    }
    lua_pushboolean(L, 1);
    return 1;
}
/* "" — пока пусто, nil — IDE закрыта */
static int l_recv(lua_State *L) {
    static char buf[65536];
    if (sock < 0) { lua_pushnil(L); return 1; }
    ssize_t k = recv(sock, buf, sizeof buf, MSG_DONTWAIT);
    if (k > 0) { lua_pushlstring(L, buf, (size_t)k); return 1; }
    if (k == 0 || (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR)) {
        sock = -1;
        lua_pushnil(L);
        return 1;
    }
    lua_pushlstring(L, "", 0);
    return 1;
}

static int l_exit(lua_State *L) { (void)L; fflush(NULL); _exit(0); }

void luaL_openlibs(lua_State *L) {
    static void (*real)(lua_State *);
    if (!real) real = dlsym(RTLD_NEXT, "luaL_openlibs");
    real(L);
    if (!bridge_path || !luaL_loadfile || !lua_pcall) return;
    /* потоки love.thread создают свои состояния Lua: мост нужен только главному */
    if (__sync_lock_test_and_set(&main_state_done, 1)) return;
    if (luaL_loadfile(L, bridge_path) == 0) {
        lua_createtable(L, 0, 4);
        lua_pushcclosure(L, l_send, 0); lua_setfield(L, -2, "send");
        lua_pushcclosure(L, l_recv, 0); lua_setfield(L, -2, "recv");
        lua_pushcclosure(L, l_exit, 0); lua_setfield(L, -2, "exit");
        lua_pushboolean(L, parent_xid != 0); lua_setfield(L, -2, "embedded");
        if (lua_pcall(L, 1, 0, 0) == 0) return;
    }
    fprintf(stderr, "[LoveIDE] мост отладки не запустился: %s\n", lua_tolstring(L, -1, NULL));
    lua_settop(L, 0);
}

/* ---- окно ---- */
#define FLAG_FULLSCREEN 0x1ULL
#define FLAG_HIDDEN 0x8ULL
#define FLAG_MAXIMIZED 0x80ULL
typedef struct SDL_Window SDL_Window;

#define REAL(name) ({ static __typeof__(&name) r; if (!r) r = dlsym(RTLD_NEXT, #name); r; })
static void *sdl(const char *n) { return dlsym(RTLD_DEFAULT, n); }

SDL_Window *SDL_CreateWindow(const char *title, int w, int h, uint64_t flags) {
    __typeof__(&SDL_CreateWindow) real = REAL(SDL_CreateWindow);
    if (!parent_xid) return real(title, w, h, flags);
    SDL_Window *win = real(title, w, h, (flags | FLAG_HIDDEN) & ~(FLAG_FULLSCREEN | FLAG_MAXIMIZED));
    if (!win) return win;
    uint32_t (*props)(SDL_Window *) = sdl("SDL_GetWindowProperties");
    void *(*ptr)(uint32_t, const char *, void *) = sdl("SDL_GetPointerProperty");
    int64_t (*num)(uint32_t, const char *, int64_t) = sdl("SDL_GetNumberProperty");
    bool (*show)(SDL_Window *) = sdl("SDL_ShowWindow");
    void *x11 = dlopen("libX11.so.6", RTLD_LAZY);
    int (*reparent)(void *, unsigned long, unsigned long, int, int) = x11 ? dlsym(x11, "XReparentWindow") : NULL;
    int (*xsync)(void *, int) = x11 ? dlsym(x11, "XSync") : NULL;
    if (props && ptr && num && reparent && xsync) {
        uint32_t p = props(win);
        void *dpy = ptr(p, "SDL.window.x11.display", NULL);
        unsigned long xw = (unsigned long)num(p, "SDL.window.x11.window", 0);
        if (dpy && xw) { reparent(dpy, xw, parent_xid, 0, 0); xsync(dpy, 0); }
    }
    if (!(flags & FLAG_HIDDEN) && show) show(win);
    return win;
}
/* окно внутри IDE не управляется оконным менеджером: полный экран делает сама IDE */
bool SDL_SetWindowFullscreen(SDL_Window *w, bool on) {
    return parent_xid ? true : REAL(SDL_SetWindowFullscreen)(w, on);
}
bool SDL_SetWindowPosition(SDL_Window *w, int x, int y) {
    return parent_xid ? true : REAL(SDL_SetWindowPosition)(w, x, y);
}
bool SDL_MaximizeWindow(SDL_Window *w) { return parent_xid ? true : REAL(SDL_MaximizeWindow)(w); }
bool SDL_MinimizeWindow(SDL_Window *w) { return parent_xid ? true : REAL(SDL_MinimizeWindow)(w); }
