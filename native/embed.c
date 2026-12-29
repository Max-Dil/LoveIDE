/* Держит «гнездо» для игры внутри окна IDE (X11/XWayland).
 *   embed <xid окна IDE>
 * Команды со stdin: geom x y w h | mode fill|native | show | hide | focus | blur | shot файл.ppm
 * Сообщения в stdout: container <xid> | child w h | gone | focus */
#include <X11/Xlib.h>
#include <X11/Xatom.h>
#include <X11/Xutil.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static Display *d;
static Window top, box, child;
static int IX, IY;                /* невидимая рамка (тень) вокруг страницы IDE */
static int X, Y, W = 16, H = 16, visible, fill, cw, ch;

static int on_error(Display *dd, XErrorEvent *e) { (void)dd; (void)e; return 0; }

static void read_insets(void) {
    Atom type; int fmt; unsigned long n = 0, rest; unsigned char *p = NULL;
    IX = IY = 0;
    if (XGetWindowProperty(d, top, XInternAtom(d, "_GTK_FRAME_EXTENTS", False), 0, 4, False, XA_CARDINAL, &type, &fmt, &n, &rest, &p) == Success && p) {
        if (n == 4 && fmt == 32) { IX = (int)((long *)p)[0]; IY = (int)((long *)p)[2]; }
        XFree(p);
    }
}
static void place(void) {
    if (visible) XMoveResizeWindow(d, box, X + IX, Y + IY, W, H);
    else XMoveResizeWindow(d, box, -20000, 0, W, H);
    XRaiseWindow(d, box);
    if (child) {
        if (fill) { if (cw != W || ch != H) XMoveResizeWindow(d, child, 0, 0, W, H); else XMoveWindow(d, child, 0, 0); }
        else XMoveWindow(d, child, (W - cw) / 2, (H - ch) / 2);
    }
    XFlush(d);
}
static void focus_game(void) {
    if (!child) return;
    XWindowAttributes a;
    if (XGetWindowAttributes(d, child, &a) && a.map_state == IsViewable) {
        XSetInputFocus(d, child, RevertToParent, CurrentTime);
        puts("focus");
    }
    XFlush(d);
}
static void shot(const char *path) {
    XWindowAttributes a;
    if (!XGetWindowAttributes(d, top, &a)) return;
    XImage *im = XGetImage(d, top, 0, 0, a.width, a.height, AllPlanes, ZPixmap);
    FILE *f = im ? fopen(path, "wb") : NULL;
    if (!f) { puts("shot failed"); return; }
    fprintf(f, "P6 %d %d 255\n", a.width, a.height);
    for (int y = 0; y < a.height; y++) for (int x = 0; x < a.width; x++) {
        unsigned long p = XGetPixel(im, x, y);
        fputc(p >> 16 & 255, f); fputc(p >> 8 & 255, f); fputc(p & 255, f);
    }
    fclose(f); XDestroyImage(im); puts("shot ok");
}
static int command(char *s) {
    char a[1024];
    if (sscanf(s, "geom %d %d %d %d", &X, &Y, &W, &H) == 4) { if (W < 1) W = 1; if (H < 1) H = 1; place(); }
    else if (sscanf(s, "mode %15s", a) == 1) { fill = !strcmp(a, "fill"); place(); }
    else if (!strncmp(s, "show", 4)) { visible = 1; place(); }
    else if (!strncmp(s, "hide", 4)) { visible = 0; place(); }
    else if (!strncmp(s, "focus", 5)) focus_game();
    else if (!strncmp(s, "blur", 4)) { XSetInputFocus(d, top, RevertToParent, CurrentTime); XFlush(d); }
    else if (sscanf(s, "shot %1023[^\n]", a) == 1) shot(a);
    else if (!strncmp(s, "quit", 4)) return 0;
    return 1;
}
int main(int argc, char **argv) {
    if (argc < 2 || !(d = XOpenDisplay(NULL))) { fprintf(stderr, "нет X11\n"); return 1; }
    setvbuf(stdout, NULL, _IOLBF, 0);
    XSetErrorHandler(on_error);
    top = strtoul(argv[1], NULL, 0);
    XSetWindowAttributes sa = {.background_pixel = 0x0d0a1c, .event_mask = SubstructureNotifyMask};
    box = XCreateWindow(d, top, -20000, 0, W, H, 0, CopyFromParent, InputOutput, CopyFromParent,
                        CWBackPixel | CWEventMask, &sa);
    XSelectInput(d, top, StructureNotifyMask | PropertyChangeMask);
    read_insets();
    /* щелчок по игре: сначала отдаём ей клавиатуру, потом пропускаем сам щелчок */
    XGrabButton(d, AnyButton, AnyModifier, box, True, ButtonPressMask, GrabModeSync, GrabModeAsync, None, None);
    XMapWindow(d, box);
    XSync(d, False);
    printf("container %lu\n", box);

    static char buf[8192]; size_t len = 0;
    for (;;) {
        while (XPending(d)) {
            XEvent e; XNextEvent(d, &e);
            if (e.type == ButtonPress) { focus_game(); XAllowEvents(d, ReplayPointer, e.xbutton.time); XFlush(d); }
            else if (e.type == ReparentNotify && e.xreparent.parent == box) {
                child = e.xreparent.window;
                XWindowAttributes a;
                if (XGetWindowAttributes(d, child, &a)) { cw = a.width; ch = a.height; }
                printf("child %d %d\n", cw, ch); place();
            }
            else if (e.type == MapNotify && e.xmap.window == child) { place(); focus_game(); }
            else if (e.type == ConfigureNotify && child && e.xconfigure.window == child && e.xconfigure.event == box) {
                int moved = fill ? (e.xconfigure.x || e.xconfigure.y)
                                 : (e.xconfigure.x != (W - e.xconfigure.width) / 2 || e.xconfigure.y != (H - e.xconfigure.height) / 2);
                if (cw != e.xconfigure.width || ch != e.xconfigure.height) {
                    cw = e.xconfigure.width; ch = e.xconfigure.height;
                    printf("child %d %d\n", cw, ch);
                    place();
                } else if (moved) place();
            }
            else if (e.type == PropertyNotify && e.xproperty.window == top && e.xproperty.atom == XInternAtom(d, "_GTK_FRAME_EXTENTS", False)) {
                int ox = IX, oy = IY; read_insets(); if (ox != IX || oy != IY) place();
            }
            else if (e.type == DestroyNotify && e.xdestroywindow.window == child) { child = 0; puts("gone"); }
            else if (e.type == DestroyNotify && e.xdestroywindow.window == top) return 0;
        }
        struct pollfd p[2] = {{0, POLLIN, 0}, {ConnectionNumber(d), POLLIN, 0}};
        poll(p, 2, -1);
        if (p[0].revents) {
            ssize_t k = read(0, buf + len, sizeof buf - 1 - len);
            if (k <= 0) return 0;
            len += k; buf[len] = 0;
            char *s = buf, *n;
            while ((n = strchr(s, '\n'))) { *n = 0; if (!command(s)) return 0; s = n + 1; }
            len = strlen(s); memmove(buf, s, len + 1);
            if (len > sizeof buf - 2) len = 0;
        }
        if (p[1].revents & (POLLERR | POLLHUP)) return 0;
    }
}
