import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Exercise the normal binary discovery and argument passing without reaching Cloudflare.
export function installFakeCloudflared(dataDir) {
  const bin = path.join(dataDir, 'bin');
  const script = path.join(import.meta.dirname, 'fake-cloudflared.mjs');
  fs.mkdirSync(bin, { recursive: true });
  if (process.platform !== 'win32') {
    const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
    fs.writeFileSync(path.join(bin, 'cloudflared'), `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`, { mode: 0o755 });
    return;
  }
  // Windows CreateProcess needs an executable. Keep the incoming arguments as one
  // untouched command line after argv[0], preserving DNS names and config file paths.
  const literal = (s) => '@"' + s.replaceAll('"', '""') + '"';
  const src = path.join(bin, 'cloudflared-fixture.cs');
  fs.writeFileSync(src, `using System;
using System.Diagnostics;
class CloudflaredFixture {
  static int Main() {
    string cmd = Environment.CommandLine.TrimStart();
    int end = cmd.StartsWith("\\\"") ? cmd.IndexOf('"', 1) + 1 : cmd.IndexOf(' ');
    string args = end < 0 ? "" : cmd.Substring(end).TrimStart();
    var start = new ProcessStartInfo(${literal(process.execPath)}, "\\\"" + ${literal(script)} + "\\\" " + args);
    start.UseShellExecute = false;
    using (var child = Process.Start(start)) { child.WaitForExit(); return child.ExitCode; }
  }
}`);
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe');
  execFileSync(compiler, ['/nologo', '/target:exe', '/out:' + path.join(bin, 'cloudflared.exe'), src], { windowsHide: true });
}
