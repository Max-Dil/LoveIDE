/* Подгружается в процесс LÖVE на macOS через DYLD_INSERT_LIBRARIES. Окно игры здесь отдельное, не внутри IDE,
 * поэтому от shim.c остаётся главное: до кода игры запускается bridge.lua — мост отладки. Файлы игры не меняются.
 * Библиотеку Lua в love.app поставляет Lua.framework, так что luaL_openlibs подменяется обычным interpose. */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

typedef struct lua_State lua_State;
typedef int (*lua_CFunction)(lua_State *);
extern void luaL_openlibs(lua_State *);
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

static char *bridge_path;
static int sock = -1;
static int main_state_done;

/* IDE закрылась или упала — игра закрывается тоже, даже если зависла в цикле или ждёт видеокарту */
static void *watch(void *fd) {
    int kq = kqueue();
    struct kevent ch, ev;
    if (kq < 0) return NULL;
    EV_SET(&ch, (uintptr_t)(intptr_t)fd, EVFILT_READ, EV_ADD | EV_CLEAR, 0, 0, NULL);
    if (kevent(kq, &ch, 1, NULL, 0, NULL) < 0) return NULL;
    for (;;) {
        int n = kevent(kq, NULL, 0, &ev, 1, NULL);
        if (n > 0 && (ev.flags & (EV_EOF | EV_ERROR))) _exit(0);
        if (n < 0 && errno != EINTR) return NULL;
    }
}

__attribute__((constructor)) static void init(void) {
    const char *b = getenv("LOVEIDE_BRIDGE"), *s = getenv("LOVEIDE_SOCK");
    if (b) bridge_path = strdup(b);
    if (s && *s) {
        struct sockaddr_un a = {.sun_family = AF_UNIX};
        strncpy(a.sun_path, s, sizeof a.sun_path - 1);
        sock = socket(AF_UNIX, SOCK_STREAM, 0);
        if (sock >= 0) {
            int one = 1;
            fcntl(sock, F_SETFD, FD_CLOEXEC);
            setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
            if (connect(sock, (struct sockaddr *)&a, sizeof a) != 0) { close(sock); sock = -1; }
        }
        pthread_t t;
        if (sock >= 0 && pthread_create(&t, NULL, watch, (void *)(intptr_t)sock) == 0) pthread_detach(t);
    }
    /* программы, которые запустит сама игра, трогать не нужно */
    unsetenv("DYLD_INSERT_LIBRARIES");
    unsetenv("LOVEIDE_BRIDGE");
    unsetenv("LOVEIDE_SOCK");
    setvbuf(stdout, NULL, _IOLBF, 0);
}

static int l_send(lua_State *L) {
    size_t n;
    const char *d = lua_tolstring(L, 1, &n);
    if (!d || sock < 0) { lua_pushboolean(L, 0); return 1; }
    while (n) {
        ssize_t k = send(sock, d, n, 0);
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

static void openlibs(lua_State *L) {
    luaL_openlibs(L);   /* внутри самой библиотеки подмена не действует, это настоящая функция */
    if (!bridge_path) return;
    /* потоки love.thread создают свои состояния Lua: мост нужен только главному */
    if (__sync_lock_test_and_set(&main_state_done, 1)) return;
    if (luaL_loadfile(L, bridge_path) == 0) {
        lua_createtable(L, 0, 4);
        lua_pushcclosure(L, l_send, 0); lua_setfield(L, -2, "send");
        lua_pushcclosure(L, l_recv, 0); lua_setfield(L, -2, "recv");
        lua_pushcclosure(L, l_exit, 0); lua_setfield(L, -2, "exit");
        lua_pushboolean(L, 0); lua_setfield(L, -2, "embedded");
        if (lua_pcall(L, 1, 0, 0) == 0) return;
    }
    fprintf(stderr, "[LoveIDE] мост отладки не запустился: %s\n", lua_tolstring(L, -1, NULL));
    lua_settop(L, 0);
}
__attribute__((used)) static const struct { const void *replacement, *replacee; } interpose[]
    __attribute__((section("__DATA,__interpose"))) = {{(const void *)openlibs, (const void *)luaL_openlibs}};
