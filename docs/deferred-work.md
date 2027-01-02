# Deferred Work

Pre-existing or out-of-scope items surfaced during reviews. Each entry records the origin, why it was deferred, and a suggested fix.

## Public shell navigation — missing `aria-current="page"`

- **Origin:** Story `14-7-public-cap-calculator` review (pre-existing, `apps/web/src/app/(public)/_components/public-shell.tsx`).
- **Issue:** The public nav links (`Calculateur`, `Démo`, `Tarifs`, `Sécurité`) do not expose `aria-current="page"` for the active route, so screen-reader users get no current-page indication. The shell is shared by `/securite`, `/demo`, and `/calculateur` and was not introduced by story 14-7.
- **Why deferred:** Pre-existing shell behavior outside the story scope; fixing it requires converting the shell header links to a client component (or reading the pathname server-side) and verifying all public routes.
- **Suggested fix:** Extract the nav links into a small client component using `usePathname()` (or pass the active path from each page) and set `aria-current={active ? "page" : undefined}` on matching links; add a test for each public route.
