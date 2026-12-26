import { homedir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Per-user data directory. Sessions live here, never inside a project, so they
 * cannot be committed by accident. Override with FRONTEND_CITE_HOME.
 */
export function dataHome(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  if (env.FRONTEND_CITE_HOME) return resolve(env.FRONTEND_CITE_HOME);
  if (platform === "win32") {
    return join(env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "frontend-cite");
  }
  if (platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "frontend-cite");
  }
  return join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "frontend-cite");
}

export function sessionsDir(home = dataHome()): string {
  return join(home, "sessions");
}

export function profilesDir(home = dataHome()): string {
  return join(home, "profiles");
}

export function modelsDir(home = dataHome()): string {
  return join(home, "models");
}
