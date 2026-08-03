import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { config as loadEnv } from "dotenv";
import { readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";

const STRAVA_API = "https://www.strava.com";
const STRAVA_OAUTH = "https://www.strava.com/oauth/token";
const ENV_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", ".env");
// Authorization writes verified and rotated credentials here. Prefer this file
// over stale token values that an MCP host may have inherited at startup.
loadEnv({ path: ENV_PATH, override: true });

type TokenState = { accessToken: string; refreshToken?: string; expiresAt?: number };
let tokenState: TokenState | undefined;

async function persistToken(token: TokenState): Promise<void> {
  const existing = await readFile(ENV_PATH, "utf8");
  const replacement = (key: string, value: string | number | undefined) => {
    if (value === undefined) return existing;
    const line = `${key}=${value}`;
    return existing.match(new RegExp(`^${key}=.*$`, "m"))
      ? existing.replace(new RegExp(`^${key}=.*$`, "m"), line)
      : `${existing.trimEnd()}\n${line}\n`;
  };
  const updated = replacement(
    "STRAVA_REFRESH_TOKEN",
    token.refreshToken,
  );
  const withAccess = updated.match(/^STRAVA_ACCESS_TOKEN=.*$/m)
    ? updated.replace(/^STRAVA_ACCESS_TOKEN=.*$/m, `STRAVA_ACCESS_TOKEN=${token.accessToken}`)
    : `${updated.trimEnd()}\nSTRAVA_ACCESS_TOKEN=${token.accessToken}\n`;
  const withExpiry = token.expiresAt === undefined
    ? withAccess
    : withAccess.match(/^STRAVA_EXPIRES_AT=.*$/m)
      ? withAccess.replace(/^STRAVA_EXPIRES_AT=.*$/m, `STRAVA_EXPIRES_AT=${token.expiresAt}`)
      : `${withAccess.trimEnd()}\nSTRAVA_EXPIRES_AT=${token.expiresAt}\n`;
  const temporaryPath = `${ENV_PATH}.tmp`;
  await writeFile(temporaryPath, withExpiry, { encoding: "utf8", mode: 0o600 });
  await rename(temporaryPath, ENV_PATH);
}

function configuredToken(): TokenState {
  if (tokenState) return tokenState;
  const accessToken = process.env.STRAVA_ACCESS_TOKEN;
  const refreshToken = process.env.STRAVA_REFRESH_TOKEN;
  if (!accessToken && !refreshToken) {
    throw new Error("Set STRAVA_REFRESH_TOKEN (recommended) or STRAVA_ACCESS_TOKEN before starting the server.");
  }
  tokenState = {
    accessToken: accessToken ?? "",
    refreshToken,
    expiresAt: process.env.STRAVA_EXPIRES_AT ? Number(process.env.STRAVA_EXPIRES_AT) : undefined,
  };
  return tokenState;
}

async function stravaError(response: Response): Promise<Error> {
  const body = await response.text();
  return new Error(`Strava API returned ${response.status}: ${body.slice(0, 600)}`);
}

async function accessToken(): Promise<string> {
  const state = configuredToken();
  const expiresSoon = !state.expiresAt || state.expiresAt <= Math.floor(Date.now() / 1000) + 60;
  if (state.accessToken && !expiresSoon) return state.accessToken;
  if (!state.refreshToken) {
    if (state.accessToken) return state.accessToken;
    throw new Error("The access token is expired and STRAVA_REFRESH_TOKEN is not set.");
  }
  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Refreshing requires STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET.");

  const response = await fetch(STRAVA_OAUTH, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: state.refreshToken,
    }),
  });
  if (!response.ok) throw await stravaError(response);
  const refreshed = (await response.json()) as { access_token: string; refresh_token: string; expires_at: number };
  tokenState = { accessToken: refreshed.access_token, refreshToken: refreshed.refresh_token, expiresAt: refreshed.expires_at };
  await persistToken(tokenState);
  return refreshed.access_token;
}

async function stravaGet(path: string, query: Record<string, string | number | undefined> = {}) {
  const url = new URL(`${STRAVA_API}${path}`);
  for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (!response.ok) throw await stravaError(response);
  return response.json();
}

function result(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], structuredContent: value };
}

export function createServer() {
  const server = new McpServer({ name: "strava-mcp", version: "0.1.0" });

  server.registerTool("get_my_profile", {
    title: "Get my Strava profile",
    description: "Return the authenticated athlete's Strava profile and settings.",
    inputSchema: {},
  }, async () => result(await stravaGet("/api/v3/athlete")));

  server.registerTool("list_my_activities", {
    title: "List my Strava activities",
    description: "List the authenticated athlete's activities in reverse chronological order.",
    inputSchema: {
      per_page: z.number().int().min(1).max(200).default(30).describe("Activities to return (1–200)."),
      page: z.number().int().min(1).default(1).describe("Page number."),
      before: z.number().int().optional().describe("Only activities before this Unix timestamp."),
      after: z.number().int().optional().describe("Only activities after this Unix timestamp."),
    },
  }, async ({ per_page, page, before, after }) =>
    result(await stravaGet("/api/v3/athlete/activities", { per_page, page, before, after })));

  server.registerTool("get_activity", {
    title: "Get a Strava activity",
    description: "Return the detailed record for one of the authenticated athlete's activities.",
    inputSchema: { activity_id: z.number().int().positive().describe("Strava activity ID.") },
  }, async ({ activity_id }) => result(await stravaGet(`/api/v3/activities/${activity_id}`)));

  return server;
}

await serveStdio(() => createServer());
