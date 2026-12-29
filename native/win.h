/* Сообщения от игры (shim_win.c) гнезду (embed_win.c) */
#define NEST_CHILD (WM_APP + 1)   /* окно игры появилось: wParam — окно, lParam — размер */
#define NEST_SIZE  (WM_APP + 2)   /* размер изменился */
#define NEST_FOCUS (WM_APP + 3)   /* игра получила клавиатуру */
#define NEST_GONE  (WM_APP + 4)   /* окно закрыто */

/* Вложить окно можно, только если оба процесса одинаково относятся к масштабу экрана (иначе SetParent отказывает,
 * ERROR_INVALID_STATE). LÖVE по умолчанию масштаб не учитывает, IDE учитывает, поэтому берём режим у окна IDE.
 * Вызывать до создания первого окна: потом режим процесса сменить уже нельзя. */
static void match_dpi(HWND w) {
    static const DPI_AWARENESS_CONTEXT *c, all[] = {DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE,
        DPI_AWARENESS_CONTEXT_SYSTEM_AWARE, DPI_AWARENESS_CONTEXT_UNAWARE};
    DPI_AWARENESS_CONTEXT of = GetWindowDpiAwarenessContext(w);
    for (c = all; c < all + 4; c++) if (AreDpiAwarenessContextsEqual(of, *c)) {
        /* если режим процесса уже закреплён, хватит и режима потока, в котором появится окно */
        if (!SetProcessDpiAwarenessContext(*c)) SetThreadDpiAwarenessContext(*c);
        return;
    }
}
