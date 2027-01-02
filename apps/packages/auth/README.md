# @nube-auth/auth

Sign-in helpers shared by the API and the dashboards. Private to this repository.

- **Google and GitHub**: `GoogleOAuthAdapter` and `GitHubOAuthAdapter` build the provider's sign-in address and turn
  the code it returns into a profile
- **Session cookies**: `createSessionCookie`, `parseSessionCookie`, and signing with `configureSessionSecret`
- **`pingpong`**: the HTTP client of the adapters and the dashboards

## pingpong

It is built on the platform's `fetch`, so it runs in the browser, on Node and on Workers. Bodies are sent as JSON, and
requests stop after 30 seconds. The dashboards import it from `@nube-auth/auth/pingpong`, which leaves the rest out of
their bundle.

```typescript
import { pingpong } from '@nube-auth/auth/pingpong';

const response = await pingpong('/v1/me', { method: 'PATCH', body: { name: 'Alice' } });

if (response.ok()) console.log(response.data); // the parsed JSON, or null
else console.error(response.status, response.body); // status 0 when the request itself failed
```
