/*
 * wasm_api.cpp - lets the web page run the C++ engine inside the browser
 * (WebAssembly), so the site works without bridge/server.py (e.g. on Vercel).
 * It wraps the same CommandHandler used by main.cpp: one command in, one JSON line out.
 * Build: see build_wasm.sh. main.cpp and server.py are unchanged.
 */
#include <string>
#include <cstring>
#include <cstdlib>
#include "CommandHandler.h"
#include <fstream>

// The WebAssembly C++ library ships file streams as templates only, so we
// create the ones the engine uses (map file and trip history) here.
template class std::basic_filebuf<char>;
template class std::basic_ifstream<char>;
template class std::basic_ofstream<char>;

static CommandHandler* handler = nullptr;
static std::string lastReply;

extern "C" {

__attribute__((export_name("crp_alloc")))
char* crp_alloc(int size) { return (char*)std::malloc(size); }

__attribute__((export_name("crp_free")))
void crp_free(char* p) { std::free(p); }

// Creates the engine and loads data/map.txt. Call once.
__attribute__((export_name("crp_init")))
void crp_init() { if (!handler) handler = new CommandHandler(); }

// Runs one command; returns a pointer to the JSON reply (valid until the next call).
__attribute__((export_name("crp_handle")))
const char* crp_handle(const char* line) {
    crp_init();
    lastReply = handler->handle(std::string(line));
    return lastReply.c_str();
}

}
