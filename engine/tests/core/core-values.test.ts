import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import {
  asRecord,
  canonicalJson,
  isPlainObject,
  isPlainObjectOfAnyRealm,
  isRecord,
  sortKeysDeep,
  stableJson,
  stableJsonOrEmpty
} from "../../form-engine/core/util/values.js";

class Thing {
  a = 1;
}

const nullPrototype = (): Record<string, unknown> => {
  const value = Object.create(null) as Record<string, unknown>;
  value.b = 1;
  value.a = 2;
  return value;
};

const cycle = (): Record<string, unknown> => {
  const value: Record<string, unknown> = { a: 1 };
  value.self = value;
  return value;
};

describe("isRecord", () => {
  it("takes any non-null object that is not an array", () => {
    for (const value of [{}, { a: 1 }, nullPrototype(), new Thing(), new Date(0), new Map()]) {
      expect(isRecord(value)).toBe(true);
    }
  });

  it("refuses null, arrays, functions and primitives", () => {
    for (const value of [null, undefined, [], [1], () => 1, "x", 1, true, 1n, Symbol("s")]) {
      expect(isRecord(value)).toBe(false);
    }
  });
});

describe("asRecord", () => {
  it("gives a record back as it is, anything else as a new empty object", () => {
    const record = { a: 1 };
    expect(asRecord(record)).toBe(record);
    expect(asRecord([1])).toEqual({});
    expect(asRecord(null)).toEqual({});
    expect(asRecord(undefined)).not.toBe(asRecord(undefined));
  });
});

describe("isPlainObject", () => {
  it("takes an object whose prototype is Object.prototype or null", () => {
    expect(isPlainObject({ a: 1 })).toBe(true);
    expect(isPlainObject(nullPrototype())).toBe(true);
  });

  it("refuses class instances, dates, maps, arrays, null and primitives", () => {
    for (const value of [new Thing(), new Date(0), new Map(), [], null, undefined, "x", 1]) {
      expect(isPlainObject(value)).toBe(false);
    }
  });
});

describe("isPlainObjectOfAnyRealm", () => {
  it("takes a plain object of this realm or another", () => {
    const foreign: unknown = runInNewContext("({ a: 1 })");
    expect(isPlainObject(foreign)).toBe(false);
    expect(isPlainObjectOfAnyRealm(foreign)).toBe(true);
    expect(isPlainObjectOfAnyRealm({ a: 1 })).toBe(true);
    expect(isPlainObjectOfAnyRealm(nullPrototype())).toBe(true);
  });

  it("refuses a tagged object and never throws on a hostile proxy", () => {
    expect(isPlainObjectOfAnyRealm({ [Symbol.toStringTag]: "Thing" })).toBe(false);
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf: () => {
          throw new Error("no");
        }
      }
    );
    expect(() => isPlainObject(hostile)).toThrow();
    expect(isPlainObjectOfAnyRealm(hostile)).toBe(false);
    for (const value of [new Thing(), new Date(0), new Map(), [], null, "x"]) {
      expect(isPlainObjectOfAnyRealm(value)).toBe(false);
    }
  });
});

describe("canonicalJson", () => {
  it("sorts keys at every level, integer-like keys first, and leaves undefined members out", () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
    expect(canonicalJson({ b: 1, 10: 2, 2: 3 })).toBe('{"2":3,"10":2,"b":1}');
    expect(canonicalJson({ b: 1, B: 2, a: 3, A: 4 })).toBe('{"A":4,"B":2,"a":3,"b":1}');
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson(nullPrototype())).toBe('{"a":2,"b":1}');
  });

  it("follows JSON.stringify's rules for everything else", () => {
    expect(canonicalJson(undefined)).toBe("null");
    expect(canonicalJson(null)).toBe("null");
    expect(canonicalJson([1, undefined])).toBe("[1,null]");
    expect(canonicalJson({ n: Number.NaN, z: -0 })).toBe('{"n":null,"z":0}');
    expect(canonicalJson({ d: new Date(0) })).toBe('{"d":"1970-01-01T00:00:00.000Z"}');
    expect(canonicalJson({ t: { toJSON: () => ({ y: 1, x: 2 }) } })).toBe('{"t":{"x":2,"y":1}}');
    expect(canonicalJson({ m: new Map([[1, 2]]) })).toBe('{"m":{}}');
    expect(() => canonicalJson({ b: 1n })).toThrow(TypeError);
    expect(() => canonicalJson(cycle())).toThrow(RangeError);
  });
});

describe("sortKeysDeep", () => {
  it("copies with every record's keys sorted, arrays entry by entry", () => {
    const sorted = sortKeysDeep({ b: [{ d: 1, c: 2 }], a: undefined });
    expect(Object.keys(sorted as object)).toEqual(["a", "b"]);
    expect(Object.keys((sorted as { b: object[] }).b[0]!)).toEqual(["c", "d"]);
  });

  it("calls no toJSON: a date becomes an empty object", () => {
    expect(sortKeysDeep(new Date(0))).toEqual({});
  });

  it("keeps an own __proto__ key as data", () => {
    const value = JSON.parse('{"__proto__": true, "a": 1}') as unknown;
    const sorted = sortKeysDeep(value) as Record<string, unknown>;
    expect(Object.keys(sorted)).toEqual(["__proto__", "a"]);
    expect(Object.getPrototypeOf(sorted)).toBe(Object.prototype);
    expect(stableJson(value)).toBe('{"__proto__":true,"a":1}');
    expect(stableJson(JSON.parse('{"__proto__": false}'))).not.toBe(stableJson(JSON.parse('{"__proto__": true}')));
  });
});

describe("stableJson and stableJsonOrEmpty", () => {
  it("write the same sorted text as canonicalJson for JSON data", () => {
    const value = { b: [1, undefined, { z: 1, y: null }], a: { d: "x", c: undefined }, 10: true };
    expect(stableJson(value)).toBe(canonicalJson(value));
    expect(stableJsonOrEmpty(value)).toBe(canonicalJson(value));
  });

  it("read the data, not toJSON", () => {
    expect(stableJson({ d: new Date(0) })).toBe('{"d":{}}');
    expect(stableJsonOrEmpty({ d: new Date(0) })).toBe('{"d":{}}');
  });

  it("differ on a top-level undefined and on what cannot be written", () => {
    expect(stableJson(undefined)).toBe("");
    expect(stableJsonOrEmpty(undefined)).toBe("null");
    expect(() => stableJson({ b: 1n })).toThrow(TypeError);
    expect(stableJsonOrEmpty({ b: 1n })).toBe("");
    expect(() => stableJson(cycle())).toThrow(RangeError);
    expect(stableJsonOrEmpty(cycle())).toBe("");
  });
});
