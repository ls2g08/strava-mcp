import { createServer } from "node:http";
import { config as loadEnv } from "dotenv";
import { readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ENV_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", ".env");
loadEnv({ path: ENV_PATH });

const clientId = process.env.STRAVA_CLIENT_ID;
const clientSecret = process.env.STRAVA_CLIENT_SECRET;
const callbackUrl = "http://localhost:8787/callback";

function setEnvValue(source: string, key: string, value: string | number): string {
  const line = `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`, "m");
  return pattern.test(source)
    ? source.replace(pattern, line)
    : `${source.trimEnd()}\n${line}\n`;
}

async function persistAuthorization(token: {
  access_token: string;
  refresh_token: string;
  expires_at: number;
}, scopes: string): Promise<void> {
  let updated = await readFile(ENV_PATH, "utf8");
  updated = setEnvValue(updated, "STRAVA_REFRESH_TOKEN", token.refresh_token);
  updated = setEnvValue(updated, "STRAVA_ACCESS_TOKEN", token.access_token);
  updated = setEnvValue(updated, "STRAVA_EXPIRES_AT", token.expires_at);
  updated = setEnvValue(updated, "STRAVA_SCOPES", scopes);

  const temporaryPath = `${ENV_PATH}.tmp`;
  await writeFile(temporaryPath, updated, { encoding: "utf8", mode: 0o600 });
  await rename(temporaryPath, ENV_PATH);
}

if (!clientId || !clientSecret) {
  throw new Error("Set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET before running this script.");
}

const authorizeUrl = new URL("https://www.strava.com/oauth/authorize");
authorizeUrl.search = new URLSearchParams({
  client_id: clientId,
  redirect_uri: callbackUrl,
  response_type: "code",
  approval_prompt: "force",
  scope: "read,activity:read",
}).toString();

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? "/", callbackUrl);
  const error = requestUrl.searchParams.get("error");
  const code = requestUrl.searchParams.get("code");

  if (requestUrl.pathname !== "/callback" || error || !code) {
    response.writeHead(400, { "Content-Type": "text/plain" });
    response.end(error ? `Authorization failed: ${error}` : "Missing authorization code.");
    server.close();
    return;
  }

  try {
    const tokenResponse = await fetch("https://www.strava.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
      }),
    });
    if (!tokenResponse.ok) throw new Error(await tokenResponse.text());
    const token = (await tokenResponse.json()) as {
      access_token: string;
      refresh_token: string;
      expires_at: number;
      scope?: string;
    };

    const grantedScopes = token.scope ?? requestUrl.searchParams.get("scope") ?? "";
    const scopeSet = new Set(grantedScopes.split(/[ ,]+/).filter(Boolean));
    if (!scopeSet.has("activity:read") && !scopeSet.has("activity:read_all")) {
      throw new Error("Strava did not grant activity access. Run authorization again and approve activity access.");
    }

    const verificationResponse = await fetch("https://www.strava.com/api/v3/athlete/activities?per_page=1&page=1", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!verificationResponse.ok) {
      throw new Error(`Strava activity verification failed (${verificationResponse.status}): ${await verificationResponse.text()}`);
    }

    await persistAuthorization(token, grantedScopes);
    console.log(`\nGranted scopes: ${grantedScopes}`);
    console.log(`Authorization verified and saved to ${ENV_PATH}`);
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end("<h1>Strava connected.</h1><p>Activity access was verified and the credentials were saved. You can close this tab.</p>");
  } catch (cause) {
    response.writeHead(500, { "Content-Type": "text/plain" });
    response.end("Token exchange failed. Check the terminal for details.");
    console.error(cause);
  } finally {
    server.close();
  }
});

server.listen(8787, "127.0.0.1", () => {
  console.log("Set your Strava app's Authorization Callback Domain to: localhost");
  console.log("\nOpen this link in your browser to authorize Strava:\n");
  console.log(authorizeUrl.toString());
});
