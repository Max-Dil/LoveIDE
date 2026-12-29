# LÖVE ждёт цель luajit; megasource создаёт её только для MSVC, а у нас LuaJIT уже собран make-ом
add_custom_target(luajit)
# статические части LÖVE ссылаются друг на друга по кругу, ld без группы их не находит
string(REPLACE "<LINK_LIBRARIES>" "-Wl,--start-group <LINK_LIBRARIES> -Wl,--end-group"
       CMAKE_CXX_CREATE_SHARED_LIBRARY "${CMAKE_CXX_CREATE_SHARED_LIBRARY}")
# -Bstatic в конце: иначе libstdc++ и winpthread подцепятся как DLL
# для MSVC эти библиотеки подключены через #pragma comment(lib), MinGW её не понимает
string(APPEND CMAKE_CXX_STANDARD_LIBRARIES " -lsecur32 -lwininet -lcrypt32 -ldwmapi -lws2_32 -lwinmm -Wl,-Bstatic")
