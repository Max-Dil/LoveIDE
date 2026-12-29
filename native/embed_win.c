/* Windows: держит «гнездо» для игры внутри окна IDE. Команды и ответы те же, что у embed.c для Linux.
 *   embed.exe <HWND окна IDE>
 * Команды со stdin: geom x y w h | mode fill|native | show | hide | focus | blur | shot файл.ppm
 * Сообщения в stdout: container <HWND> | child w h | gone | focus */
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <windowsx.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "win.h"

#define CMD  (WM_APP + 10)        /* строка со stdin */
#define HUNG (WM_APP + 11)        /* игра зависла (1) или ожила (0) */

static HWND top, box;
static HWND volatile child;
static int X, Y, W = 16, H = 16, cw, ch;
static bool visible, fill, hung;

static void say(const char *f, ...) {
    char b[128];
    va_list a; va_start(a, f);
    int n = vsnprintf(b, sizeof b, f, a);
    va_end(a);
    DWORD k; WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), b, n, &k, NULL);
}
static void place(void) {
    /* спрятанная игра уезжает за край окна: так она продолжает рисовать */
    SetWindowPos(box, HWND_TOP, visible ? X : -20000, visible ? Y : 0, W, H, SWP_NOACTIVATE);
    if (!child) return;
    /* ASYNC: зависшая игра не должна подвесить и нас */
    const UINT f = SWP_NOACTIVATE | SWP_NOZORDER | SWP_ASYNCWINDOWPOS;
    if (fill) SetWindowPos(child, NULL, 0, 0, W, H, f);
    else SetWindowPos(child, NULL, (W - cw) / 2, (H - ch) / 2, 0, 0, f | SWP_NOSIZE);
}
static void focus_game(void) {
    if (!child || hung || !IsWindowVisible(child)) return;
    /* если пользователь сейчас в другой программе, клавиатуру у неё не отбираем */
    if (GetForegroundWindow() != top) return;
    SetFocus(child);
    say("focus\n");
}
static void shot(const char *path) {
    RECT r;
    wchar_t w[1024];
    FILE *f = MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1024) && GetWindowRect(top, &r) ? _wfopen(w, L"wb") : NULL;
    if (!f) { say("shot failed\n"); return; }
    int sw = r.right - r.left, sh = r.bottom - r.top;
    HDC s = GetDC(NULL), m = CreateCompatibleDC(s);
    BITMAPINFO bi = {.bmiHeader = {sizeof bi.bmiHeader, sw, -sh, 1, 32, BI_RGB, 0, 0, 0, 0, 0}};
    unsigned char *px = NULL;
    HBITMAP b = CreateDIBSection(m, &bi, DIB_RGB_COLORS, (void **)&px, NULL, 0);
    SelectObject(m, b);
    BitBlt(m, 0, 0, sw, sh, s, r.left, r.top, SRCCOPY);
    GdiFlush();
    fprintf(f, "P6 %d %d 255\n", sw, sh);
    for (int i = 0; px && i < sw * sh; i++) { fputc(px[i * 4 + 2], f); fputc(px[i * 4 + 1], f); fputc(px[i * 4], f); }
    fclose(f); DeleteDC(m); DeleteObject(b); ReleaseDC(NULL, s);
    say("shot ok\n");
}
static void command(char *s) {
    char a[1024];
    if (sscanf(s, "geom %d %d %d %d", &X, &Y, &W, &H) == 4) { if (W < 1) W = 1; if (H < 1) H = 1; place(); }
    else if (sscanf(s, "mode %15s", a) == 1) { fill = !strcmp(a, "fill"); place(); }
    else if (!strncmp(s, "show", 4)) { visible = true; place(); }
    else if (!strncmp(s, "hide", 4)) { visible = false; place(); }
    else if (!strncmp(s, "focus", 5)) focus_game();
    else if (!strncmp(s, "blur", 4)) { if (child && GetFocus() == child) SetFocus(top); }
    else if (sscanf(s, "shot %1023[^\r\n]", a) == 1) shot(a);
    else if (!strncmp(s, "quit", 4)) PostQuitMessage(0);
}
static DWORD WINAPI reader(void *u) {
    (void)u;
    static char buf[8192];
    size_t len = 0;
    DWORD k;
    while (ReadFile(GetStdHandle(STD_INPUT_HANDLE), buf + len, (DWORD)(sizeof buf - 1 - len), &k, NULL) && k) {
        len += k; buf[len] = 0;
        char *s = buf, *n;
        while ((n = strchr(s, '\n'))) { *n = 0; PostMessageW(box, CMD, 0, (LPARAM)_strdup(s)); s = n + 1; }
        len = strlen(s); memmove(buf, s, len + 1);
        if (len > sizeof buf - 2) len = 0;
    }
    PostMessageW(box, CMD, 0, 0);       /* IDE закрылась */
    return 0;
}
/* Windows объединяет ввод вложенных окон: зависшая игра заморозила бы и мышь с клавиатурой IDE,
 * а нажать «Остановить» стало бы нечем. Следим за ней и на время зависания ввод разделяем. */
static DWORD WINAPI watchdog(void *u) {
    (void)u;
    HWND bad = NULL;
    int miss = 0;
    for (;; Sleep(300)) {
        HWND c = child;
        if (!c) { bad = NULL; miss = 0; continue; }
        DWORD_PTR r;
        if (!IsWindow(c)) PostMessageW(box, NEST_GONE, (WPARAM)c, 0);
        else if (SendMessageTimeoutW(c, WM_NULL, 0, 0, SMTO_BLOCK, 700, &r)) { miss = 0; if (bad == c) { bad = NULL; PostMessageW(box, HUNG, 0, (LPARAM)c); } }
        else if (++miss == 2 && bad != c) { bad = c; PostMessageW(box, HUNG, 1, (LPARAM)c); }
    }
}
static void split_input(HWND c, bool apart) {
    DWORD g = GetWindowThreadProcessId(c, NULL), i = GetWindowThreadProcessId(top, NULL), me = GetCurrentThreadId();
    if (!g) return;
    AttachThreadInput(g, me, !apart);
    AttachThreadInput(g, i, !apart);
    if (apart) SetFocus(top);
}
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
    switch (m) {
    case CMD:
        if (!l) PostQuitMessage(0); else { command((char *)l); free((char *)l); }
        return 0;
    case NEST_CHILD:
        child = (HWND)w; hung = false; cw = LOWORD(l); ch = HIWORD(l);
        say("child %d %d\n", cw, ch);
        place(); focus_game();
        return 0;
    case NEST_SIZE:
        if ((HWND)w == child && (cw != LOWORD(l) || ch != HIWORD(l))) { cw = LOWORD(l); ch = HIWORD(l); say("child %d %d\n", cw, ch); place(); }
        return 0;
    case NEST_FOCUS: say("focus\n"); return 0;
    case NEST_GONE:
        if ((HWND)w == child) { child = NULL; hung = false; say("gone\n"); if (GetForegroundWindow() == top) SetFocus(top); }
        return 0;
    case HUNG:
        if ((HWND)l == child && hung != !!w) { hung = !!w; split_input(child, hung); }
        return 0;
    case WM_ERASEBKGND: {
        RECT r; GetClientRect(h, &r);
        HBRUSH b = CreateSolidBrush(RGB(0x0d, 0x0a, 0x1c));
        FillRect((HDC)w, &r, b); DeleteObject(b);
        return 1;
    }
    case WM_DESTROY: PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}
int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, wchar_t *args, int show) {
    (void)prev; (void)show;
    top = (HWND)(ULONG_PTR)_wcstoui64(args, NULL, 0);
    /* координаты приходят в настоящих пикселях */
    match_dpi(top);
    WNDCLASSW c = {.lpfnWndProc = proc, .hInstance = inst, .lpszClassName = L"LoveIDENest", .hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW)};
    RegisterClassW(&c);
    box = CreateWindowExW(WS_EX_NOPARENTNOTIFY, c.lpszClassName, L"", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS, -20000, 0, W, H, top, NULL, inst, NULL);
    if (!box) return 1;
    say("container %llu\n", (unsigned long long)(ULONG_PTR)box);
    CloseHandle(CreateThread(NULL, 0, reader, NULL, 0, NULL));
    CloseHandle(CreateThread(NULL, 0, watchdog, NULL, 0, NULL));
    MSG m;
    while (GetMessageW(&m, NULL, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }
    return 0;
}
