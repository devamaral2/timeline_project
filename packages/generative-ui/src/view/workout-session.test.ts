import { describe, expect, it } from "vitest";
import type { WalkingRunningData } from "@repo/contracts";
import { workoutClock, workoutRouteOf, workoutViewOf, WORKOUT_ROUTE_BOX } from "./workout-session";

const walk: WalkingRunningData = {
  activity: "walking",
  startedAt: "2027-03-02T07:00:00-03:00",
  finishedAt: "2027-03-02T07:40:00-03:00",
  durationSeconds: 2400,
  calories: 200,
  avgHeartRateBpm: 120,
  maxHeartRateBpm: 150,
  minHeartRateBpm: 90,
  distanceMeters: 2500,
  hrZoneSeconds: [600, 1200, 600, 0, 0, 0],
  groundContactMs: { average: 300, min: 200, max: 600 },
  splits: [
    { distanceMeters: 1000, durationSeconds: 1000, heartRateBpm: 110 },
    { distanceMeters: 1000, durationSeconds: 900 },
    { distanceMeters: 500, durationSeconds: 500 },
  ],
};

describe("workoutViewOf", () => {
  it("lead com a distância, o ritmo médio e o dia com os horários", () => {
    const view = workoutViewOf("walking_running", walk);
    expect(view.title).toBe("Terça, 2 de março · 07:00 → 07:40");
    expect(view.headline).toEqual({ label: "Distância", value: "2,50", unit: "km" });
    expect(view.side).toEqual({ label: "Duração", value: "40:00" });
    expect(view.stats.map((stat) => stat.value)).toEqual(["16:00", "120", "200"]);
    expect(view.signals).toEqual([{ name: "FC máxima", value: "150 bpm", aside: "mín 90" }]);
  });

  it("numera os km fechados, mede o resto e enche a barra do trecho mais rápido", () => {
    const { splits } = workoutViewOf("walking_running", walk);
    expect(splits.map((split) => [split.label, split.pace, split.speed, split.partial])).toEqual([
      ["km 1", "16:40", 90, false],
      ["km 2", "15:00", 100, false],
      ["0,50 km", "16:40", 90, true],
    ]);
    expect(splits[1]!.heartRate).toBeNull();
  });

  it("mostra as seis zonas, com traço onde não houve tempo, e a média entre os extremos", () => {
    const view = workoutViewOf("walking_running", walk);
    expect(view.zones.map((zone) => zone.label)).toEqual(["< Z1", "Z1", "Z2", "Z3", "Z4", "Z5"]);
    expect(view.zones[1]).toMatchObject({ time: "20:00", percent: "50,0%" });
    expect(view.zones[3]).toMatchObject({ time: null, percent: null });
    expect(view.form).toEqual([{ name: "Contato com o solo", value: "300 ms", min: "200", max: "600", position: 25 }]);
  });

  it("treino livre lead com a duração e não repete a FC nos sinais", () => {
    const view = workoutViewOf("free_training", {
      startedAt: "2027-03-02T18:00:00-03:00",
      durationSeconds: 3725,
      calories: 300,
      avgHeartRateBpm: 130,
      maxHeartRateBpm: 170,
      aerobicTrainingEffect: 2.5,
    });
    expect(view.title).toBe("Terça, 2 de março · 18:00 → 19:02");
    expect(view.headline).toEqual({ label: "Duração", value: "1:02:05" });
    expect(view.side).toEqual({ label: "Calorias", value: "300 kcal" });
    expect(view.stats.map((stat) => stat.label)).toEqual(["FC média, bpm", "FC máxima"]);
    expect(view.signals).toEqual([]);
    expect(view.route).toBeNull();
    expect(view.splits).toEqual([]);
    expect(view.zones).toEqual([]);
    expect(view.effect).toEqual({ rows: [{ name: "Aeróbico", amount: 2.5, value: "2,5" }], load: null });
  });

  it("o extremo sem a média aparece sozinho", () => {
    const view = workoutViewOf("walking_running", {
      activity: "walking",
      startedAt: "2027-03-02T07:00:00-03:00",
      durationSeconds: 600,
      distanceMeters: 1000,
      minHeartRateBpm: 90,
      maxSpeedKmh: 7,
      maxCadenceSpm: 150,
    });
    expect(view.signals).toEqual([
      { name: "FC mínima", value: "90 bpm" },
      { name: "Velocidade máxima", value: "7,00 km/h" },
      { name: "Cadência máxima", value: "150 passos/min" },
    ]);
  });

  it("esteira nunca desenha trajeto", () => {
    const view = workoutViewOf("treadmill", { ...walk, route: [[0, 0], [0.001, 0.001]] } as WalkingRunningData);
    expect(view.route).toBeNull();
  });
});

describe("workoutRouteOf", () => {
  it("cabe na caixa, com o norte para cima", () => {
    const route = workoutRouteOf([[0, 0], [0.01, 0], [0.01, 0.01]])!;
    const { width, height } = WORKOUT_ROUTE_BOX;
    expect(route.points[0]![1]).toBeGreaterThan(route.points.at(-1)![1]);
    for (const [x, y] of route.points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(height);
    }
  });

  it("uma reta norte-sul continua uma reta", () => {
    const route = workoutRouteOf([[0, 0], [0.01, 0]])!;
    expect(route.points[0]![0]).toBe(route.points.at(-1)![0]);
    expect(route.points.flat().some(Number.isNaN)).toBe(false);
  });

  it("sem dois lugares diferentes não há trajeto", () => {
    expect(workoutRouteOf(undefined)).toBeNull();
    expect(workoutRouteOf([[1, 1]])).toBeNull();
    expect(workoutRouteOf([[1, 1], [1, 1]])).toBeNull();
  });
});

describe("workoutClock", () => {
  it("só mostra a hora quando há", () => {
    expect(workoutClock(59)).toBe("0:59");
    expect(workoutClock(3600)).toBe("1:00:00");
  });
});
