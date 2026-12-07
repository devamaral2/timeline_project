import { expect, test } from "vitest";
import { projectMarkStyle } from "./project-mark";

test("the mark takes the hue the server sends", () => {
  expect(projectMarkStyle({ hue: 227 })).toEqual({ "--project-hue": 227 });
  expect(projectMarkStyle({ hue: 0 })).toEqual({ "--project-hue": 0 });
});

test("a neutral mark has no hue: the neutral color of the CSS applies", () => {
  expect(projectMarkStyle({ hue: null })).toEqual({});
});
