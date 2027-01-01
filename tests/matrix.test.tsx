// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { useReducer } from "react";
import { applyEdit } from "../shared/edits.ts";
import { sampleDecision } from "../shared/sample.ts";
import type { Decision } from "../shared/types.ts";
import { Matrix } from "../web/src/Matrix.tsx";
import { make } from "./helpers.ts";

function Live({ start }: { start: Decision }) {
  const [d, edit] = useReducer(applyEdit, start);
  return <Matrix decision={d} onEdit={edit} />;
}
const order = () => within(screen.getByRole("list", { name: "Ranking" })).getAllByRole("listitem").map((x) => x.textContent!.slice(0, 2));
const slide = (name: string, value: number) => fireEvent.change(screen.getByLabelText(`Weight of ${name}`), { target: { value } });

describe("matrix screen", () => {
  it("keeps each tower in its place while the ranking changes", () => {
    render(<Live start={make([8, 5], [[4, 2], [2, 4]])} />);
    const places = () => Object.fromEntries(within(screen.getByRole("list", { name: "Ranking" })).getAllByRole("listitem").map((x) => [x.textContent!.slice(0, 2), x.style.gridColumn]));
    expect(places()).toEqual({ O0: "1", O1: "2" });
    slide("F0", 4);
    expect(order()).toEqual(["O1", "O0"]);
    expect(places()).toEqual({ O0: "1", O1: "2" });
  });
  it("lights up a factor in every tower, and scores with one click on a block", () => {
    const { container } = render(<Live start={make([8, 5], [[4, 2], [2, 4]])} />);
    const dimmed = () => [...container.querySelectorAll("ol .floor.opacity-30")].map((x) => x.getAttribute("title"));
    expect(dimmed()).toEqual([]);
    fireEvent.mouseEnter(screen.getByLabelText("Weight of F0").closest("li")!);
    expect(dimmed()).toEqual(["F1", "F1"]);
    fireEvent.click(screen.getByLabelText("O1: F0").parentElement!.querySelectorAll(".pip")[4]!);
    expect(screen.getByLabelText("O1: F0")).toHaveValue("5");
    expect(screen.getByLabelText("O0: F0")).toHaveValue("4");
  });
  it("updates ranking, headline and tipping points as a slider moves", () => {
    render(<Live start={make([8, 5], [[4, 2], [2, 4]])} />);
    expect(order()).toEqual(["O0", "O1"]);
    expect(screen.getByText(/O1 wins if F0 drops to 4/)).toBeVisible();
    slide("F0", 5);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("tie");
    slide("F0", 4);
    expect(order()).toEqual(["O1", "O0"]);
  });
  it("changes a score, including back to unknown", async () => {
    render(<Live start={make([5], [[5], [1]])} />);
    const cell = screen.getByLabelText("O0: F0");
    await userEvent.selectOptions(cell, "1");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("tie");
    await userEvent.selectOptions(cell, "Unknown");
    expect(cell).toHaveAttribute("data-v", "?");
    expect(screen.getByText(/Could be 1.0 to 5.0/)).toBeVisible();
  });
  it("rules an option out when a factor becomes a must-have", async () => {
    render(<Live start={make([9, 1], [[5, 1], [3, 3]])} />);
    expect(order()[0]).toBe("O0");
    await userEvent.click(screen.getByLabelText("F1 is a must-have"));
    expect(order()[0]).toBe("O1");
    expect(screen.getByText("Ruled out: F1")).toBeVisible();
  });
  it("highlights the words behind an item and labels guesses", async () => {
    render(<Live start={sampleDecision} />);
    await userEvent.click(screen.getByLabelText("Why: Commute"));
    const words = screen.getByLabelText("Your words");
    expect(words.querySelectorAll("mark")).toHaveLength(1);
    expect(words.querySelector("mark")).toHaveTextContent("commute is over an hour");
    await userEvent.click(screen.getByLabelText("Why: Stay put, Commute"));
    expect(words.querySelectorAll("mark")).toHaveLength(0);
    expect(words).toHaveTextContent("is a guess");
  });
  it("adds, renames and removes", async () => {
    render(<Live start={make([5], [[5], [1]])} />);
    await userEvent.type(screen.getByLabelText("Add an option"), "Third{Enter}");
    expect(screen.getByLabelText("Third: F0")).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Add a factor"), "Fun{Enter}");
    expect(screen.getByLabelText("Weight of Fun")).toHaveValue("5");
    const name = screen.getByLabelText("Option name: O0");
    await userEvent.clear(name);
    await userEvent.type(name, "Renamed{Enter}");
    expect(screen.getByLabelText("Renamed: F0")).toBeVisible();
    await userEvent.click(screen.getByLabelText("Remove option Renamed"));
    expect(screen.queryByLabelText("Renamed: F0")).toBeNull();
  });
  it("restores a name when it is cleared or Escape is pressed", async () => {
    render(<Live start={make([5], [[5], [1]])} />);
    const name = screen.getByLabelText("Option name: O0");
    await userEvent.clear(name);
    await userEvent.tab();
    expect(name).toHaveValue("O0");
    await userEvent.type(name, "zzz{Escape}");
    await userEvent.tab();
    expect(name).toHaveValue("O0");
  });
  it("survives removing everything", async () => {
    render(<Live start={make([5], [[5], [1]])} />);
    await userEvent.click(screen.getByLabelText("Remove factor F0"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Add something that matters");
    await userEvent.click(screen.getByLabelText("Remove option O0"));
    await userEvent.click(screen.getByLabelText("Remove option O1"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Add another option");
  });
});

describe("options that could go several ways", () => {
  const row = (name: string) => within(screen.getByRole("list", { name: "Ranking" })).getAllByRole("listitem").find((x) => x.textContent!.startsWith(name))!;
  const chance = (name: string, value: number) => fireEvent.change(screen.getByLabelText(`Chance of ${name}, O0`), { target: { value } });

  it("splits an option, then one score, and averages by chance", async () => {
    render(<Live start={make([5, 5], [[4, 3], [4, 4]])} />);
    expect(screen.queryByLabelText("How it could turn out")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "O0 could go different ways" }));
    expect(screen.getByText(/These score the same so far/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "F1 depends on how O1 goes" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "F1 depends on how O0 goes" }));
    await userEvent.selectOptions(screen.getByLabelText("O0, Goes well: F1"), "5");
    await userEvent.selectOptions(screen.getByLabelText("O0, Goes badly: F1"), "1");
    expect(screen.queryByText(/These score the same so far/)).toBeNull();
    expect(row("O0")).toHaveTextContent("Goes well: 4.5, Goes badly: 2.5");
    expect(row("O0")).toHaveTextContent("Could be 2.5 to 4.5, depending on how it goes");
    chance("Goes well", 70);
    expect(screen.getByLabelText("Chance of Goes badly, O0")).toHaveValue("30");
    expect(row("O0")).toHaveTextContent("Goes well: 4.5 (70%), Goes badly: 2.5 (30%)");
    expect(row("O0")).toHaveTextContent("3.9");
    expect(row("O0")).not.toHaveTextContent("Could be");
  });
  it("can take it all back", async () => {
    render(<Live start={make([5, 5], [[4, 3], [4, 4]])} />);
    await userEvent.click(screen.getByRole("button", { name: "O0 could go different ways" }));
    await userEvent.click(screen.getByRole("button", { name: "F1 depends on how O0 goes" }));
    await userEvent.selectOptions(screen.getByLabelText("O0, Goes well: F1"), "5");
    await userEvent.click(screen.getByRole("button", { name: "F1 is the same however O0 goes" }));
    expect(screen.getByLabelText("O0: F1")).toHaveValue("3");
    chance("Goes well", 70);
    await userEvent.click(screen.getByRole("button", { name: "I don’t know how likely, O0" }));
    expect(screen.getByLabelText("Chance of Goes well, O0")).toHaveAttribute("aria-valuetext", "not said");
    await userEvent.click(screen.getByRole("button", { name: "Remove outcome Goes badly" }));
    expect(screen.queryByLabelText("How it could turn out")).toBeNull();
  });
  it("counts a tap on the untouched slider as an answer", async () => {
    render(<Live start={make([5], [[4], [4]])} />);
    await userEvent.click(screen.getByRole("button", { name: "O0 could go different ways" }));
    fireEvent.pointerUp(screen.getByLabelText("Chance of Goes well, O0"));
    expect(screen.getByLabelText("Chance of Goes well, O0")).toHaveAttribute("aria-valuetext", "50%");
    expect(screen.getByLabelText("Chance of Goes badly, O0")).toHaveAttribute("aria-valuetext", "50%");
  });
  it("adds up to four ways, and warns when one fails a must-have", async () => {
    render(<Live start={make([5], [[4], [4]], [0])} />);
    await userEvent.click(screen.getByRole("button", { name: "O0 could go different ways" }));
    await userEvent.type(screen.getByLabelText("Another way O0 could go"), "Never starts{Enter}");
    await userEvent.type(screen.getByLabelText("Another way O0 could go"), "Moves abroad{Enter}");
    expect(screen.queryByLabelText("Another way O0 could go")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "F0 depends on how O0 goes" }));
    await userEvent.selectOptions(screen.getByLabelText("O0, Goes well: F0"), "5");
    await userEvent.selectOptions(screen.getByLabelText("O0, Never starts: F0"), "1");
    expect(within(screen.getByRole("group", { name: "O0, outcomes" })).getByText("fails F0")).toBeVisible();
    expect(screen.queryByText(/Ruled out/)).toBeNull();
  });
  it("asks how likely when that decides it, and takes the answer", async () => {
    render(<Live start={make([6, 4], [[3, 3], [3, 4]])} />);
    await userEvent.click(screen.getByRole("button", { name: "O0 could go different ways" }));
    await userEvent.click(screen.getByRole("button", { name: "F0 depends on how O0 goes" }));
    await userEvent.selectOptions(screen.getByLabelText("O0, Goes well: F0"), "5");
    await userEvent.selectOptions(screen.getByLabelText("O0, Goes badly: F0"), "Unknown");
    const box = within(screen.getByRole("region", { name: "Worth finding out" }));
    await userEvent.selectOptions(box.getByLabelText("Answer: O0, Goes badly, F0"), "1");
    expect(screen.getByLabelText("O0, Goes badly: F0")).toHaveValue("1");
    expect(box.getByText("O0 wins if “Goes well” is at least 70% likely.")).toBeVisible();
    await userEvent.selectOptions(box.getByLabelText("Answer: how likely is Goes well, O0"), "80");
    expect(screen.getByLabelText("Chance of Goes well, O0")).toHaveValue("80");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("O0");
    expect(within(screen.getByRole("region", { name: "What would change it" })).getByText(/at least 70% likely/)).toHaveTextContent("now 80%");
  });
});
