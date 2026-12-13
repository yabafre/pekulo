import { describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { Section } from "@pekulo/ui";
import { DeleteAccountRow } from "./delete-account-row";
import { ExportDataRow } from "./export-data-row";
import { renderWithTamagui } from "../../../../../../test/setup";
import fr from "../../../../../../messages/fr.json";
import en from "../../../../../../messages/en.json";

// Story 11-2, AC-8 (verbatim from story 11-2-account-deletion:21):
//   […] the « Vos données » section holds a second row labelled « Supprimer
//   mon compte » with the sub-label « Cascade sur toutes les tables ·
//   irréversible », rendered in the destructive variant with a Trash2 +
//   « Supprimer » control — in both fr and en. […] When the section is scanned
//   for accessibility, Then it reports zero violations and both row controls
//   expose an accessible name.
// Mirrors export-data-row.a11y.test.tsx, plus the check that only exists once
// there are TWO rows: the export and delete controls must be distinguishable
// by accessible name, because their visible verbs (« Exporter » /
// « Supprimer ») are meaningless side by side in a rotor.
// The row mounts its dialog, and the dialog reaches the mutation hook; without
// this mock the real hook asks for a QueryClient the test never provides.
vi.mock("../_hooks/use-delete-account", () => ({
  useDeleteUserAccount: () => ({ mutate: vi.fn(), isPending: false, error: null, reset: vi.fn() }),
}));
vi.mock("@/lib/offline/cache-db", () => ({ purgeOfflineCache: vi.fn(async () => undefined) }));

const EMAIL = "alex@pekulo.local";

describe("DeleteAccountRow a11y (story 11-2)", () => {
  it("has no axe violations", async () => {
    const { container } = renderWithTamagui(
      <DeleteAccountRow
        label={fr.settings.data.deleteLabel}
        sub={fr.settings.data.deleteSub}
        action={fr.settings.data.deleteAction}
        email={EMAIL}
      />,
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it("has no axe violations in the two-row « Tes données » landmark", async () => {
    // AC-5 (verbatim from story 14-2-landing-pricing-and-waitlist:18):
    //   Given a French user viewing Settings → "Tes données" or the Cap donut,
    //   When the UI renders, Then every string uses consistent informal French
    //   tutoiement ("Tes données", "Saisis {email} pour confirmer.", "de ton cap",
    //   etc.) and all unit and accessibility tests pass.
    expect(fr.settings.data.title).toBe("Tes données");
    expect(fr.settings.data.deleteConfirmPrompt).toBe("Saisis {email} pour confirmer.");
    const { container } = renderWithTamagui(
      <Section ariaLabel={fr.settings.data.title} title={fr.settings.data.title}>
        <ExportDataRow
          label={fr.settings.data.exportLabel}
          sub={fr.settings.data.exportSub}
          action={fr.settings.data.exportAction}
        />
        <DeleteAccountRow
          label={fr.settings.data.deleteLabel}
          sub={fr.settings.data.deleteSub}
          action={fr.settings.data.deleteAction}
          email={EMAIL}
        />
      </Section>,
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it("exposes the control under the full row label, not the bare verb", async () => {
    const { getByRole } = renderWithTamagui(
      <DeleteAccountRow
        label={fr.settings.data.deleteLabel}
        sub={fr.settings.data.deleteSub}
        action={fr.settings.data.deleteAction}
        email={EMAIL}
      />,
    );
    // Contains the visible text « Supprimer », so WCAG 2.5.3 holds.
    const control = getByRole("button", { name: fr.settings.data.deleteLabel });
    expect(control).toBeInTheDocument();
  });

  it("gives the export and delete controls distinct accessible names", async () => {
    const { getByRole } = renderWithTamagui(
      <Section ariaLabel={fr.settings.data.title} title={fr.settings.data.title}>
        <ExportDataRow
          label={fr.settings.data.exportLabel}
          sub={fr.settings.data.exportSub}
          action={fr.settings.data.exportAction}
        />
        <DeleteAccountRow
          label={fr.settings.data.deleteLabel}
          sub={fr.settings.data.deleteSub}
          action={fr.settings.data.deleteAction}
          email={EMAIL}
        />
      </Section>,
    );
    expect(getByRole("link", { name: fr.settings.data.exportLabel })).toBeInTheDocument();
    expect(getByRole("button", { name: fr.settings.data.deleteLabel })).toBeInTheDocument();
  });

  it("hands focus back to the row control when the dialog closes (aped-review 11-2)", async () => {
    // The dialog lives outside PekuloDialog.Trigger, so Tamagui cannot restore
    // focus by itself; without the hand-off a keyboard user lands on <body>.
    const user = userEvent.setup();
    const { getByRole, findAllByRole } = renderWithTamagui(
      <DeleteAccountRow
        label={fr.settings.data.deleteLabel}
        sub={fr.settings.data.deleteSub}
        action={fr.settings.data.deleteAction}
        email={EMAIL}
      />,
    );
    const control = getByRole("button", { name: fr.settings.data.deleteLabel });
    control.focus();
    await user.keyboard("{Enter}");
    // Tamagui mounts the adapted (sheet) variant next to the modal: two nodes.
    await findAllByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(control));
  });

  it("ships every settings.data key in both fr and en", () => {
    // The setup mock backs getTranslations with the FR catalogue only, so the
    // en rendering cannot be asserted directly. Key parity is the real guard:
    // a key present in one catalogue and missing from the other is a runtime
    // next-intl error for half the users.
    const frKeys = Object.keys(fr.settings.data).sort();
    const enKeys = Object.keys(en.settings.data).sort();
    expect(enKeys).toEqual(frKeys);
    for (const key of frKeys) {
      const value = (en.settings.data as Record<string, string>)[key];
      expect(value, `en.settings.data.${key} is empty`).toBeTruthy();
    }
  });
});
