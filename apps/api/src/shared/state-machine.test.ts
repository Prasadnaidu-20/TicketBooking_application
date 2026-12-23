import { describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { IllegalTransitionError } from "../errors/illegal-transition-error.js";
import { defineStateMachine } from "./state-machine.js";

// A toy machine, so the primitive is tested on its own, with nothing from the booking domain.
type DoorState = "closed" | "open" | "locked" | "broken";
type DoorEvent = "open" | "close" | "lock" | "unlock" | "smash";

const STATES: DoorState[] = ["closed", "open", "locked", "broken"];
const EVENTS: DoorEvent[] = ["open", "close", "lock", "unlock", "smash"];

const door = defineStateMachine<DoorState, DoorEvent>({
  name: "door",
  transitions: {
    closed: { open: "open", lock: "locked", smash: "broken" },
    open: { close: "closed", smash: "broken" },
    locked: { unlock: "closed", smash: "broken" },
    broken: {},
  },
});

// Written out by hand, independently of the machine above. If the machine changes, this table
// has to change too, which is what makes the matrix test below mean something.
const LEGAL: [DoorState, DoorEvent, DoorState][] = [
  ["closed", "open", "open"],
  ["closed", "lock", "locked"],
  ["closed", "smash", "broken"],
  ["open", "close", "closed"],
  ["open", "smash", "broken"],
  ["locked", "unlock", "closed"],
  ["locked", "smash", "broken"],
];

describe("defineStateMachine", () => {
  describe("the full transition matrix", () => {
    for (const from of STATES) {
      for (const event of EVENTS) {
        const legal = LEGAL.find(([f, e]) => f === from && e === event);

        if (legal) {
          it(`${from} + ${event} -> ${legal[2]}`, () => {
            expect(door.next(from, event)).toBe(legal[2]);
            expect(door.can(from, event)).toBe(true);
          });
        } else {
          it(`${from} + ${event} is illegal`, () => {
            expect(() => door.next(from, event)).toThrow(IllegalTransitionError);
            expect(door.can(from, event)).toBe(false);
          });
        }
      }
    }

    it("covers every state and event (guards the test itself)", () => {
      expect([...door.states].sort()).toEqual([...STATES].sort());
      // 4 states x 5 events: nothing was skipped by the loops above.
      expect(STATES.length * EVENTS.length).toBe(20);
      expect(LEGAL.length).toBe(7);
    });
  });

  describe("error", () => {
    it("says what was attempted, on what, and from which state", () => {
      let caught: unknown;
      try {
        door.next("locked", "open");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(IllegalTransitionError);
      expect(caught).toMatchObject({
        machine: "door",
        from: "locked",
        event: "open",
        statusCode: 409,
        code: "ILLEGAL_STATE_TRANSITION",
        message: 'Cannot apply "open" to a door in state "locked"',
      });
    });
  });

  describe("queries", () => {
    it("lists the events that can leave a state", () => {
      expect([...door.eventsFrom("closed")].sort()).toEqual(["lock", "open", "smash"]);
      expect(door.eventsFrom("broken")).toEqual([]);
    });

    it("knows terminal states: those nothing leads out of", () => {
      expect(door.isTerminal("broken")).toBe(true);
      for (const state of ["closed", "open", "locked"] as const) {
        expect(door.isTerminal(state)).toBe(false);
      }
    });

    it("answers whether any event moves from one state to another", () => {
      expect(door.canMove("closed", "locked")).toBe(true);
      expect(door.canMove("locked", "open")).toBe(false);
      expect(door.canMove("broken", "closed")).toBe(false);
      // Staying put is not a move unless some event loops back.
      expect(door.canMove("closed", "closed")).toBe(false);
    });

    it("supports an event that loops back to the same state", () => {
      const counter = defineStateMachine<"partial" | "full", "refund_some" | "refund_rest">({
        name: "refund",
        transitions: {
          partial: { refund_some: "partial", refund_rest: "full" },
          full: {},
        },
      });

      expect(counter.next("partial", "refund_some")).toBe("partial");
      expect(counter.canMove("partial", "partial")).toBe(true);
    });
  });

  describe("the same change of state for different reasons", () => {
    // The reason the machine is keyed by (state, event) and not (from, to).
    const seat = defineStateMachine<"available" | "sold", "refund" | "expire" | "sell">({
      name: "seat",
      transitions: {
        available: { sell: "sold" },
        sold: { refund: "available" },
      },
    });

    it("lets a refund free a sold seat but not an expiry", () => {
      expect(seat.next("sold", "refund")).toBe("available");
      expect(() => seat.next("sold", "expire")).toThrow(IllegalTransitionError);
    });
  });

  describe("bad input", () => {
    it("treats events named like inherited object properties as illegal", () => {
      for (const event of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
        expect(() => door.next("closed", event as DoorEvent)).toThrow(IllegalTransitionError);
        expect(door.can("closed", event as DoorEvent)).toBe(false);
      }
    });

    it("throws a plain error, not a 409, for a state it has never heard of", () => {
      // The data (say, a status read from the database) does not match the code: a bug.
      let caught: unknown;
      try {
        door.next("ajar" as DoorState, "open");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(IllegalTransitionError);
      expect((caught as Error).message).toContain('unknown state "ajar"');
      expect(() => door.isTerminal("ajar" as DoorState)).toThrow(/unknown state/);
      expect(() => door.eventsFrom("constructor" as DoorState)).toThrow(/unknown state/);
    });

    it("refuses to be defined with a target that is not a declared state", () => {
      expect(() =>
        defineStateMachine<"a" | "b", "go">({
          name: "bad",
          transitions: {
            a: { go: "b" },
            // @ts-expect-error "c" is not a declared state: also a compile error, not just a runtime one
            b: { go: "c" },
          },
        }),
      ).toThrow(/"c" is not a declared state/);
    });

    it("does not compile when a state is left out of the table", () => {
      expect(() =>
        defineStateMachine<"a" | "b", "go">(
          // @ts-expect-error "b" is missing from transitions
          { name: "incomplete", transitions: { a: {} } },
        ),
      ).not.toThrow();
    });
  });

  describe("through the HTTP error handler", () => {
    it("turns an illegal transition into the standard 409 error body", async () => {
      const app = buildApp();
      app.get("/test/illegal", () => door.next("locked", "open"));

      const response = await app.inject({ method: "GET", url: "/test/illegal" });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        error: {
          code: "ILLEGAL_STATE_TRANSITION",
          message: 'Cannot apply "open" to a door in state "locked"',
          requestId: expect.any(String) as string,
        },
      });

      await app.close();
    });
  });
});
