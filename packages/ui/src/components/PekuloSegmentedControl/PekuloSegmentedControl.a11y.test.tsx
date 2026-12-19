import { describe, it, expect, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { Sun, Moon, Monitor } from "lucide-react";
import { renderWithTamagui, axe } from "../../../test/setup.tsx";
import { PekuloSegmentedControl } from "./PekuloSegmentedControl";

describe("PekuloSegmentedControl a11y", () => {
  it("has no serious/critical violations", async () => {
    const { container } = renderWithTamagui(
      <PekuloSegmentedControl
        value="system"
        onChange={vi.fn()}
        ariaLabel="Thème"
        options={[
          { value: "system", label: "Système", icon: Monitor },
          { value: "dark", label: "Sombre", icon: Moon },
          { value: "light", label: "Clair", icon: Sun },
        ]}
      />,
    );
    const r = await axe(container);
    expect(
      (r.violations ?? []).filter((v) => v.impact === "serious" || v.impact === "critical"),
    ).toEqual([]);
  });
  it("emits onChange on segment click", () => {
    const onChange = vi.fn();
    const { getAllByRole } = renderWithTamagui(
      <PekuloSegmentedControl<"a" | "b">
        value="a"
        onChange={onChange}
        ariaLabel="x"
        options={[
          { value: "a", label: "A", icon: Sun },
          { value: "b", label: "B", icon: Moon },
        ]}
      />,
    );
    fireEvent.click(getAllByRole("radio")[1]);
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("supports arrow, Home, and End keyboard navigation with roving tabindex", () => {
    const onChange = vi.fn();
    const { getAllByRole } = renderWithTamagui(
      <PekuloSegmentedControl<"a" | "b" | "c">
        value="b"
        onChange={onChange}
        ariaLabel="mode"
        options={[
          { value: "a", label: "A", icon: Monitor },
          { value: "b", label: "B", icon: Moon },
          { value: "c", label: "C", icon: Sun },
        ]}
      />,
    );
    const radios = getAllByRole("radio");
    expect(radios[0]!.getAttribute("tabindex")).toBe("-1");
    expect(radios[1]!.getAttribute("tabindex")).toBe("0");
    expect(radios[2]!.getAttribute("tabindex")).toBe("-1");

    fireEvent.keyDown(radios[1]!, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    expect(document.activeElement).toBe(radios[2]);

    fireEvent.keyDown(radios[2]!, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("a");
    expect(document.activeElement).toBe(radios[0]);

    fireEvent.keyDown(radios[0]!, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    expect(document.activeElement).toBe(radios[2]);

    fireEvent.keyDown(radios[2]!, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("a");
    expect(document.activeElement).toBe(radios[0]);
  });

  it("keeps first option tabbable on unmatched value", () => {
    const { getAllByRole, container } = renderWithTamagui(
      <PekuloSegmentedControl<string>
        value="unknown"
        onChange={vi.fn()}
        ariaLabel="mode"
        options={[
          { value: "a", label: "A", icon: Sun },
          { value: "b", label: "B", icon: Moon },
        ]}
      />,
    );
    const radios = getAllByRole("radio");
    expect(radios[0]!.getAttribute("tabindex")).toBe("0");
    expect(radios[1]!.getAttribute("tabindex")).toBe("-1");
    expect(container.querySelectorAll("svg")[0]!.getAttribute("stroke")).toBe(
      "var(--colorSecondary)",
    );
  });

  it("renders null when options is empty", () => {
    const { queryByRole } = renderWithTamagui(
      <PekuloSegmentedControl<string> value="a" onChange={vi.fn()} ariaLabel="mode" options={[]} />,
    );
    expect(queryByRole("radiogroup")).toBeNull();
  });

  it("uses CSS variable colors on icons so light and dark themes stay legible", () => {
    const { container } = renderWithTamagui(
      <PekuloSegmentedControl<"a" | "b">
        value="b"
        onChange={vi.fn()}
        ariaLabel="mode"
        options={[
          { value: "a", label: "A", icon: Sun },
          { value: "b", label: "B", icon: Moon },
        ]}
      />,
    );
    const svgs = container.querySelectorAll("svg");
    expect(svgs[0]!.getAttribute("stroke")).toBe("var(--colorSecondary)");
    expect(svgs[1]!.getAttribute("stroke")).toBe("var(--color)");
  });
});
