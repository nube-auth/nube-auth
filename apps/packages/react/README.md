# @nube-auth/react

React hooks for [Nube Auth](https://nubeauth.com): the current user, their license, subscription, sessions and checkout.

## Installation

```bash
pnpm add @nube-auth/react
```

## Setup

Wrap your app with `NubeAuthProvider`. Create `config` outside the component, or a new client is made on every render:

```tsx
import { NubeAuthProvider } from '@nube-auth/react';

const config = {
  gatewayUrl: 'https://api.example.com',
  appId: 'APP0abc123',
  sessionToken: sessionStorage.getItem('session_token') ?? undefined,
};

function App() {
  return (
    <NubeAuthProvider config={config}>
      <YourApp />
    </NubeAuthProvider>
  );
}
```

The [Integration Guide](https://docs.nubeauth.com/integration/quickstart) shows how to sign a user in and get the
session token.

**The hooks work only when your site and the API share a parent domain**, such as `app.example.com` and
`api.example.com` in your own installation. On another domain the browser blocks their requests for now; use `fetch` as
[the guide shows](https://docs.nubeauth.com/integration/quickstart#in-the-browser).

## Hooks

### useMe

Get and update the current user:

```tsx
import { useMe } from '@nube-auth/react';

function Profile() {
  const { user, isLoading, update, isUpdating } = useMe();

  if (isLoading) return <div>Loading...</div>;

  return (
    <div>
      <h1>{user?.name}</h1>
      <p>{user?.email}</p>
      <button onClick={() => update({ name: 'New Name' })} disabled={isUpdating}>
        Update Name
      </button>
    </div>
  );
}
```

### useLicense and useSubscription

Read the user's license and subscription. `useLicense` needs `appId` in the config:

```tsx
import { useLicense, useSubscription } from '@nube-auth/react';

function Plan() {
  const { license, isActive } = useLicense();
  const { subscription, cancel, resume } = useSubscription();

  if (!isActive) return <a href="/pricing">Choose a plan</a>;

  return (
    <div>
      <p>{license?.plan?.name}</p>
      {subscription?.periodEnd && <p>Paid until {new Date(subscription.periodEnd).toLocaleDateString()}</p>}
      <button onClick={() => cancel('Too expensive')}>Cancel</button>
      <button onClick={() => resume()}>Resume</button>
    </div>
  );
}
```

### useCheckout

Start a checkout, with an optional promo code:

```tsx
import { useCheckout, useMe } from '@nube-auth/react';

function BuyButton({ priceId }: { priceId: string }) {
  const { user } = useMe();
  const { checkout, isLoading, checkoutError } = useCheckout({
    onSuccess: (session) => {
      window.location.href = session.checkoutUrl;
    },
  });

  if (!user) return null;

  return (
    <>
      <button
        disabled={isLoading}
        onClick={() =>
          checkout({
            priceId,
            userId: user.id,
            customerEmail: user.email,
            successUrl: 'https://app.example.com/billing/success',
            cancelUrl: 'https://app.example.com/billing',
            promoCode: 'LAUNCH50', // optional
          })
        }
      >
        Buy
      </button>
      {checkoutError && <p>{checkoutError.message}</p>}
    </>
  );
}
```

A promo code that cannot be used is skipped. With `promoCodeBehavior: 'strict'` the checkout stops with a
`PromoCodeError` instead. `validatePromo` checks a code without starting a checkout.

### useSessions

List and end the user's sessions:

```tsx
import { useSessions } from '@nube-auth/react';

function Sessions() {
  const { sessions, isLoading, deleteSession, deleteAll } = useSessions();

  if (isLoading) return <div>Loading...</div>;

  return (
    <div>
      <button onClick={() => deleteAll()}>End All Sessions</button>
      {sessions.map((session) => (
        <div key={session.id}>
          <p>
            {session.userAgent} {session.isCurrent && '(this one)'}
          </p>
          <button onClick={() => deleteSession(session.id)}>End</button>
        </div>
      ))}
    </div>
  );
}
```

### useAuth

`useAuth` reads the cookie of the Nube Auth dashboards, so it is not for your app. Use `useMe` to see if someone is
signed in.

## Custom Query Client

If you want to provide your own React Query client:

```tsx
import { QueryClient } from '@tanstack/react-query';
import { NubeAuthProvider } from '@nube-auth/react';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 10, // 10 minutes
    },
  },
});

function App() {
  return (
    <NubeAuthProvider
      config={config}
      queryClient={queryClient}
    >
      <YourApp />
    </NubeAuthProvider>
  );
}
```
