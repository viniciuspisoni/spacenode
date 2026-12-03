# End-to-end client for tests/e2e/run.mjs on Windows (WinHTTP + Credential Manager).
# run.mjs configures and builds this itself; on macOS it calls clang++ directly.
cmake_minimum_required (VERSION 3.19)
project (spacenode_archicad_e2e CXX)

set (CMAKE_CXX_STANDARD 20)
set (CMAKE_CXX_STANDARD_REQUIRED ON)
find_package (Threads REQUIRED)

set (SN_ROOT "${CMAKE_CURRENT_LIST_DIR}/../..")
add_executable (e2e_test
    e2e_test.cpp
    "${SN_ROOT}/core/Json.cpp" "${SN_ROOT}/core/Util.cpp" "${SN_ROOT}/core/ApiClient.cpp"
    "${SN_ROOT}/core/Generation.cpp" "${SN_ROOT}/core/Controller.cpp"
    "${SN_ROOT}/platform/ConfiguredApiBaseUrl.cpp")
target_link_libraries (e2e_test PRIVATE Threads::Threads)

if (WIN32)
    target_sources (e2e_test PRIVATE "${SN_ROOT}/platform/win/WinPlatform.cpp")
    target_compile_options (e2e_test PRIVATE /W4 /WX /permissive- /utf-8)
    target_compile_definitions (e2e_test PRIVATE _CRT_SECURE_NO_WARNINGS)
    target_link_libraries (e2e_test PRIVATE winhttp.lib crypt32.lib advapi32.lib shell32.lib ole32.lib)
else ()
    message (FATAL_ERROR "On macOS run.mjs builds the e2e client with clang++ directly.")
endif ()
