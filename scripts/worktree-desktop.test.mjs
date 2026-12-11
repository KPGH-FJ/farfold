import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { expect, it } from "vitest";
import {
  readRunningProcess,
  sandboxProfile,
  worktreeTarget,
} from "./worktree-desktop.mjs";

it.skipIf(process.platform !== "darwin")(
  "refuses a competing launch before any Accessibility action",
  () => {
    const root = mkdtempSync("/private/tmp/farfold-launch-owner-test.");
    try {
      const lock = path.join(root, "running.lock");
      mkdirSync(lock);
      const winner = { launch: "winning-launch", pid: 42 };
      writeFileSync(path.join(lock, "process.json"), JSON.stringify(winner));
      expect(readRunningProcess(root, winner)).toEqual(winner);
      expect(() =>
        readRunningProcess(root, { ...winner, launch: "losing-launch" }),
      ).toThrow("does not belong to this launch");
      expect(() => readRunningProcess(root, { ...winner, pid: 43 })).toThrow(
        "does not belong to this launch",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform !== "darwin")(
  "only builds into the selected worktree, even when target links elsewhere",
  () => {
    const root = mkdtempSync("/private/tmp/farfold-build-target-test.");
    try {
      const worktree = path.join(root, "worktree");
      const peer = path.join(root, "peer");
      mkdirSync(peer);
      mkdirSync(path.join(worktree, "src-tauri"), { recursive: true });
      const target = path.join(worktree, "src-tauri", "target");
      symlinkSync(peer, target);
      expect(() => worktreeTarget(worktree)).toThrow("own Cargo target");
      rmSync(target);
      expect(worktreeTarget(worktree)).toBe(target);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

const sandboxProbe = `
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

static int denied(int error) { return error == EPERM || error == EACCES; }

static int unix_socket_denied(const char *path, int (*operation)(int, const struct sockaddr *, socklen_t)) {
  struct sockaddr_un address = { .sun_len = sizeof(address), .sun_family = AF_UNIX };
  if (strlcpy(address.sun_path, path, sizeof(address.sun_path)) >= sizeof(address.sun_path)) return 0;
  int descriptor = socket(AF_UNIX, SOCK_STREAM, 0);
  if (descriptor < 0) return denied(errno);
  int result = operation(descriptor, (struct sockaddr *)&address, sizeof(address));
  int success = result < 0 && denied(errno);
  close(descriptor);
  return success;
}

int main(int argc, char **argv) {
  if (argc != 6) return 1;
  int owned = open(argv[1], O_WRONLY | O_CREAT | O_EXCL, 0600);
  if (owned < 0 || write(owned, "owned", 5) != 5 || close(owned) != 0) return 2;
  if (open(argv[2], O_RDONLY) >= 0 || !denied(errno)) return 3;
  if (open(argv[2], O_WRONLY) >= 0 || !denied(errno)) return 4;
  if (open(argv[3], O_WRONLY | O_CREAT | O_EXCL, 0600) >= 0 || !denied(errno)) return 5;

  int listener = socket(AF_INET, SOCK_STREAM, 0);
  if (listener >= 0) {
    struct sockaddr_in address = { .sin_len = sizeof(address), .sin_family = AF_INET };
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(listener, (struct sockaddr *)&address, sizeof(address)) == 0 || !denied(errno)) return 6;
    close(listener);
  } else if (!denied(errno)) return 7;

  pid_t pid;
  char *const arguments[] = { "/usr/bin/security", "help", NULL };
  char *const environment[] = { NULL };
  int spawn_result = posix_spawn(&pid, arguments[0], NULL, NULL, arguments, environment);
  if (spawn_result == 0) {
    waitpid(pid, NULL, 0);
    return 8;
  }
  if (!denied(spawn_result)) return 9;
  if (!unix_socket_denied(argv[4], connect)) return 10;
  if (!unix_socket_denied(argv[5], bind)) return 11;
  if (unlink(argv[4]) >= 0 || !denied(errno)) return 12;
  puts("own-write cross-run-read-denied cross-run-write-denied evidence-write-denied listener-denied credential-command-denied unix-connect-denied unix-bind-denied unix-unlink-denied");
  return 0;
}
`;

it.skipIf(process.platform !== "darwin" || process.arch !== "arm64")(
  "isolates a candidate from peer files and sockets, local listeners and the credential command",
  async () => {
    const root = mkdtempSync("/private/tmp/farfold-seatbelt-test.");
    const peerServer = createServer((connection) => connection.destroy());
    try {
      const run = path.join(root, "candidate");
      mkdirSync(run, { mode: 0o700 });
      for (const name of ["home", "temp", "fixture"])
        mkdirSync(path.join(run, name));
      const executable = path.join(run, "probe");
      const profile = path.join(run, "profile.sb");
      const owned = path.join(run, "fixture", "owned");
      const peer = path.join(root, "peer-canary");
      const peerSocket = path.join(root, "peer.sock");
      const blockedSocket = path.join(root, "blocked.sock");
      writeFileSync(peer, "synthetic peer data");
      await once(peerServer.listen(peerSocket), "listening");
      const peerBefore = lstatSync(peerSocket);
      expect(peerBefore.isSocket()).toBe(true);
      writeFileSync(profile, sandboxProfile(run, executable));
      execFileSync(
        "/usr/bin/xcrun",
        ["clang", "-x", "c", "-o", executable, "-"],
        {
          input: sandboxProbe,
          timeout: 15_000,
        },
      );
      const result = execFileSync(
        "/usr/bin/sandbox-exec",
        [
          "-f",
          profile,
          executable,
          owned,
          peer,
          path.join(run, "evidence-forgery"),
          peerSocket.replace("/private/tmp/", "/tmp/"),
          blockedSocket.replace("/private/tmp/", "/tmp/"),
        ],
        { encoding: "utf8", timeout: 5_000 },
      );
      expect(result.trim()).toBe(
        "own-write cross-run-read-denied cross-run-write-denied evidence-write-denied listener-denied credential-command-denied unix-connect-denied unix-bind-denied unix-unlink-denied",
      );
      expect(readFileSync(owned, "utf8")).toBe("owned");
      expect(readFileSync(peer, "utf8")).toBe("synthetic peer data");
      expect(lstatSync(peerSocket).ino).toBe(peerBefore.ino);
      expect(existsSync(blockedSocket)).toBe(false);
    } finally {
      if (peerServer.listening) await once(peerServer.close(), "close");
      rmSync(root, { recursive: true, force: true });
    }
  },
  25_000,
);
