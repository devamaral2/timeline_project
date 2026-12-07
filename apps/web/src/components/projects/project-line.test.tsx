import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { projectFixture } from "@/test/project-fixture";
import { ProjectLine, ProjectMark } from "./project-line";

const personal = projectFixture("p1", "diario", true);
const named = projectFixture("p2", "timeline_project", false, { glyph: "sun", hue: 227 });

const drawn = (mark: Element | null) => [...(mark?.querySelectorAll("svg path") ?? [])].map((path) => path.getAttribute("d"));

test("the project line shows the name of the project and its mark, drawn from the catalog in the hue it carries", () => {
  const { container } = render(<ProjectLine project={named} />);

  expect(screen.getByText("timeline_project")).toBeInTheDocument();
  const mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(mark).toHaveAttribute("data-project-glyph", "sun");
  expect(mark).toHaveAttribute("data-neutral", "false");
  expect(mark?.style.getPropertyValue("--project-hue")).toBe("227");
  expect(mark).toHaveTextContent("");
  expect(drawn(mark)).toEqual(["M5 1h1"]);
});

test("a neutral mark has no hue of its own", () => {
  const { container } = render(<ProjectLine project={personal} />);

  expect(screen.getByText("diario")).toBeInTheDocument();
  const mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(mark).toHaveAttribute("data-personal", "true");
  expect(mark).toHaveAttribute("data-neutral", "true");
  expect(mark?.style.getPropertyValue("--project-hue")).toBe("");
  expect(drawn(mark)).toEqual(["M2 1h1"]);
});

test("the glyph and the hue come from the project, whatever its name says", () => {
  const { container, rerender } = render(<ProjectMark project={{ ...named, glyph: "knot", glyphChosen: true, hue: null, color: "neutral" }} />);
  let mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(drawn(mark)).toEqual(["M1 1h1", "M1 2h1"]);
  expect(mark).toHaveAttribute("data-neutral", "true");

  rerender(<ProjectMark project={{ ...personal, glyph: "rocket", hue: 0 }} />);
  mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(drawn(mark)).toEqual(["M7 1h1"]);
  expect(mark).toHaveAttribute("data-neutral", "false");
  expect(mark?.style.getPropertyValue("--project-hue")).toBe("0");
});

test("the mark beside the name is decorative, and a lone mark takes the project name as its accessible name", () => {
  const { container, rerender } = render(<ProjectLine project={named} />);
  expect(container.querySelector("[data-project-mark]")).toHaveAttribute("aria-hidden", "true");

  rerender(<ProjectMark project={named} labelled />);
  const mark = screen.getByRole("img", { name: "timeline_project" });
  expect(drawn(mark)).toEqual(["M5 1h1"]);
});
