# Strava MCP for ChatGPT

A local, read-only Model Context Protocol (MCP) server that lets ChatGPT review
your Strava profile and activities. It communicates over standard input/output
(`stdio`), so your Strava credentials remain in a local `.env` file while
ChatGPT receives only the data returned by the tools it calls.

Use it to ask ChatGPT questions such as:

- "Review my recent training and identify any trends."
- "Compare my latest three rides."
- "How has my running pace changed this month?"
- "Give me the details of my most recent activity."

## Tools available to ChatGPT

- `get_my_profile` - retrieve the authenticated athlete's profile
- `list_my_activities` - retrieve recent activities, with paging and date filters
- `get_activity` - retrieve a detailed activity by its Strava ID

All tools are read-only. The server cannot create, edit, or delete Strava
activities.

## Set up Strava access

1. In [Strava API Settings](https://www.strava.com/settings/api), create an
   application and copy its client ID and client secret.
2. Set the application's **Authorization Callback Domain** to `localhost`.
3. Create a `.env` file in the project root:

   ```dotenv
   STRAVA_CLIENT_ID=your_client_id
   STRAVA_CLIENT_SECRET=your_client_secret
   ```

4. Install the dependencies and authorize Strava:

   ```sh
   npm install
   npm run authorize
   ```

5. Open the link printed in the terminal and approve `read,activity:read`.
   The helper verifies activity access and saves the issued tokens to `.env`
   automatically.
6. Check the project:

   ```sh
   npm run build
   ```

## Connect it to ChatGPT

Add this local MCP server to a ChatGPT environment that supports `stdio` MCP
servers, replacing the path below with the absolute path to your checkout:

```json
{
  "command": "npx",
  "args": [
    "tsx",
    "C:/absolute/path/to/strava-mcp/src/index.ts"
  ]
}
```

Restart or refresh the ChatGPT client after changing its MCP configuration.
Once the server is available, select or invoke it in a conversation and ask
ChatGPT about your Strava activity.

The server reads credentials from the project's `.env` file. Do not duplicate
tokens in the ChatGPT/MCP host configuration: copied values become stale when
Strava rotates a refresh token.

You can also run `npm run inspect` to test the tools interactively before
connecting them to ChatGPT.

## Security

- Never commit `.env`, access tokens, refresh tokens, or the client secret.
- OAuth credentials stay in the local `.env` file. Activity data returned by a
  tool is provided to ChatGPT so it can answer your request.
- The requested `activity:read` scope can read activities visible to Everyone
  and Followers. Activities set to Only You require `activity:read_all`, which
  this project does not request by default.
- The server exposes read-only tools and does not modify your Strava account.

## Token refresh

Strava access tokens are short-lived. The server refreshes them automatically
and saves the latest rotated access and refresh tokens back to `.env`, so normal
restarts do not require another authorization. Reauthorize only if access is
revoked, the `.env` file is lost, the Strava application changes, or additional
scopes are required.
