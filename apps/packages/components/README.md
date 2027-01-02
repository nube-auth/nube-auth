# @nube-auth/components

The components, icons and styles shared by the dashboards, the home page and the docs. Private to this repository.

```tsx
import { Button, Card, CardBody, CardHeader, CardTitle, Icon } from '@nube-auth/components';

<Card>
  <CardHeader>
    <CardTitle>Profile</CardTitle>
  </CardHeader>
  <CardBody>
    <Button variant="primary">
      <Icon icon="Check" size={16} /> Save
    </Button>
  </CardBody>
</Card>
```

Run `pnpm build:packages` after a change: the dashboards use the built version.

## What Is Inside

`src/index.ts` exports everything. The props are in each component's types.

- `src/base`: buttons, inputs, dialogs, tables and the other basic parts, from
  [Selia](https://github.com/nauvalazhar/selia)
- `src/components`: parts made for Nube Auth, such as `LoginCard`, `SessionCard`, `EmptyState`, `InfoGrid`, `DataTable`
  and `ThemeToggle`
- `src/icons`: one `Icon` for all icons and brand logos. `IconType` lists the names; add new ones there
- `src/hooks/useTheme.ts`: reads and changes the light or dark theme

Put a component here when two places need it. Otherwise keep it in its dashboard.

## Styles

- `styles/tokens.css`: the brand colors, light and dark. Change a color here
- `styles/theme.css`: the names Selia and the dashboards use for them
- `styles/dashboard.css` and `styles/selia.css`: the Tailwind setup of the two dashboards

Dark applies with `.dark` or `data-theme="dark"`, or when the system asks for it and the user has not chosen light.
