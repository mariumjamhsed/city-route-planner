/*
  File   : web/engine/engine.js
  Purpose: Runs the C++ engine (compiled to planner.wasm) inside the browser, so the
           page works without bridge/server.py (for example when hosted on Vercel).
           It gives the engine a tiny in-memory file system holding data/map.txt.
  Use    : await CrpEngine.init(); const json = CrpEngine.handle("ROUTE_DIST|Saddar|Clifton");
*/
(function () {
  const files = {};          // path -> Uint8Array (the in-memory file system)
  const fds = {};            // open file descriptors
  let nextFd = 4;            // 0,1,2 = stdio, 3 = the "." folder
  let mem, exp;

  const ENOENT = 44, EBADF = 8, ESUCCESS = 0;
  const view = () => new DataView(mem.buffer);
  const bytes = () => new Uint8Array(mem.buffer);
  const readStr = (ptr, len) => new TextDecoder().decode(bytes().slice(ptr, ptr + len));
  const clean = p => p.replace(/^\.\//, '').replace(/^\//, '');

  function iovs(ptr, count) {
    const v = view(), out = [];
    for (let i = 0; i < count; i++) out.push([v.getUint32(ptr + i * 8, true), v.getUint32(ptr + i * 8 + 4, true)]);
    return out;
  }

  const wasi = {
    environ_get: () => ESUCCESS,
    environ_sizes_get: (c, s) => { view().setUint32(c, 0, true); view().setUint32(s, 0, true); return ESUCCESS; },
    proc_exit: code => { throw new Error('engine exited ' + code); },
    fd_prestat_get: (fd, ptr) => {
      if (fd !== 3) return EBADF;
      view().setUint8(ptr, 0); view().setUint32(ptr + 4, 1, true); return ESUCCESS;
    },
    fd_prestat_dir_name: (fd, ptr) => { bytes()[ptr] = 46; return ESUCCESS; },   // "."
    fd_fdstat_get: (fd, ptr) => {
      const v = view();
      v.setUint8(ptr, fd <= 2 ? 2 : fd === 3 ? 3 : 4);
      v.setUint16(ptr + 2, 0, true);
      v.setBigUint64(ptr + 8, 0xffffffffffffffffn, true);
      v.setBigUint64(ptr + 16, 0xffffffffffffffffn, true);
      return ESUCCESS;
    },
    fd_fdstat_set_flags: () => ESUCCESS,
    path_open: (dirfd, dirflags, pathPtr, pathLen, oflags, rb, ri, fdflags, fdOut) => {
      const path = clean(readStr(pathPtr, pathLen));
      const create = oflags & 1, trunc = oflags & 8;
      if (!(path in files)) { if (!create) return ENOENT; files[path] = new Uint8Array(0); }
      if (trunc) files[path] = new Uint8Array(0);
      const fd = nextFd++;
      fds[fd] = { path, pos: (fdflags & 1) ? files[path].length : 0 };
      view().setUint32(fdOut, fd, true);
      return ESUCCESS;
    },
    fd_close: fd => { delete fds[fd]; return ESUCCESS; },
    fd_seek: (fd, offset, whence, outPtr) => {
      const f = fds[fd]; if (!f) return EBADF;
      const size = files[f.path].length;
      const base = whence === 0 ? 0 : whence === 1 ? f.pos : size;
      f.pos = Math.max(0, base + Number(offset));
      view().setBigUint64(outPtr, BigInt(f.pos), true);
      return ESUCCESS;
    },
    fd_read: (fd, iovPtr, iovCnt, nPtr) => {
      const f = fds[fd]; let n = 0;
      if (f) {
        const data = files[f.path];
        for (const [p, len] of iovs(iovPtr, iovCnt)) {
          const chunk = data.subarray(f.pos, f.pos + len);
          bytes().set(chunk, p); f.pos += chunk.length; n += chunk.length;
          if (chunk.length < len) break;
        }
      }
      view().setUint32(nPtr, n, true);
      return ESUCCESS;
    },
    fd_write: (fd, iovPtr, iovCnt, nPtr) => {
      let n = 0; const parts = [];
      for (const [p, len] of iovs(iovPtr, iovCnt)) { parts.push(bytes().slice(p, p + len)); n += len; }
      const f = fds[fd];
      if (f) {
        for (const part of parts) {
          const old = files[f.path];
          const out = new Uint8Array(Math.max(old.length, f.pos + part.length));
          out.set(old); out.set(part, f.pos); files[f.path] = out; f.pos += part.length;
        }
      } else if (fd === 2) {
        console.warn(new TextDecoder().decode(parts.length ? parts.reduce((a, b) => { const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; }) : new Uint8Array()));
      }
      view().setUint32(nPtr, n, true);
      return ESUCCESS;
    }
  };

  let ready = null;
  window.CrpEngine = {
    // Loads the map file and the engine. Safe to call more than once.
    init(base) {
      if (ready) return ready;
      base = base || '';
      ready = (async () => {
        const [map, wasmBytes] = await Promise.all([
          fetch(base + 'data/map.txt').then(r => { if (!r.ok) throw new Error('map.txt not found'); return r.arrayBuffer(); }),
          fetch(base + 'engine/planner.wasm').then(r => { if (!r.ok) throw new Error('planner.wasm not found'); return r.arrayBuffer(); })
        ]);
        files['data/map.txt'] = new Uint8Array(map);
        const { instance } = await WebAssembly.instantiate(wasmBytes, { wasi_snapshot_preview1: wasi });
        exp = instance.exports; mem = exp.memory;
        exp._initialize();
        exp.crp_init();
      })();
      return ready;
    },
    // One command in, one JSON line (string) out.
    handle(cmd) {
      const enc = new TextEncoder().encode(cmd + '\0');
      const p = exp.crp_alloc(enc.length);
      bytes().set(enc, p);
      const r = exp.crp_handle(p);
      exp.crp_free(p);
      let end = r; const b = bytes(); while (b[end] !== 0) end++;
      return new TextDecoder().decode(b.slice(r, end));
    }
  };
})();
