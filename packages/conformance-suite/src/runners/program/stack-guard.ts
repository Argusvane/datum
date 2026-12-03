/**
 * The server hosts' stack guard, for the qjs-wasi runner. quickjs-ng checks no stack under WASI, and the module's C
 * stack is a fixed 64 KiB of linear memory below `__stack_pointer`'s initial value, above the module's static data.
 * The FastAPI host (`datum_sandbox_wasmtime/_stack.py`) and the Spring Boot host (`StackGuardRewrite`) rewrite every
 * `global.set` of that pointer so a value below the floor plus 512 bytes, or above the top, traps: a run that reaches
 * the floor is a trap and a 503, never a verdict. node:wasi has no such check, so without this a run past the floor
 * writes over the module's statics and may still print an answer here that the servers would never give.
 *
 * The rewrite here makes the same check and also keeps the lowest value the pointer took in an exported global
 * (`datum_stack_low`), which a run reads after `_start` to say how much of the stack it used; a run stopped by the
 * check leaves 0 there. It reads the module's layout as the hosts do: the stack pointer and the data segments by
 * their names, the floor 64 KiB below the pointer's initial value. A module it cannot read exactly is refused.
 */

/** wasm-ld's default `-z stack-size`, which the quickjs-ng release builds of `qjs-wasi.wasm` keep. */
export const STACK_SIZE = 64 * 1024;
/** How far above the floor the stack pointer must stay, as on both hosts: four times LLVM's 128-byte red zone. */
export const LEAF_ROOM = 512;
/** The exported global holding the lowest stack pointer of a run (0 once the check stopped it). */
export const STACK_LOW_EXPORT = "datum_stack_low";

export interface StackGuardedModule {
  /** The rewritten module. */
  bytes: Uint8Array;
  floor: number;
  top: number;
  /** How many `global.set` instructions of the stack pointer are checked. */
  checks: number;
}

export class StackGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StackGuardError";
  }
}

const MAGIC = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
const CUSTOM = 0;
const TYPE = 1;
const IMPORT = 2;
const FUNCTION = 3;
const GLOBAL = 6;
const EXPORT = 7;
const CODE = 10;
const DATA = 11;
const I32 = 0x7f;
const VALUE_TYPES = new Set([0x7f, 0x7e, 0x7d, 0x7c, 0x7b, 0x70, 0x6f]);
const OP = {
  unreachable: 0x00,
  if: 0x04,
  end: 0x0b,
  localGet: 0x20,
  localSet: 0x21,
  localTee: 0x22,
  globalGet: 0x23,
  globalSet: 0x24,
  i32Const: 0x41,
  i32LtU: 0x49,
  i32GtU: 0x4b,
  i32Sub: 0x6b,
  empty: 0x40
};

function uleb(value: number): number[] {
  const out: number[] = [];
  let rest = value >>> 0;
  for (;;) {
    const byte = rest & 0x7f;
    rest >>>= 7;
    if (rest === 0) {
      out.push(byte);
      return out;
    }
    out.push(byte | 0x80);
  }
}

function sleb(value: number): number[] {
  const out: number[] = [];
  let rest = value | 0;
  for (;;) {
    const byte = rest & 0x7f;
    rest >>= 7;
    if ((rest === 0 && (byte & 0x40) === 0) || (rest === -1 && (byte & 0x40) !== 0)) {
      out.push(byte);
      return out;
    }
    out.push(byte | 0x80);
  }
}

class Reader {
  constructor(
    readonly bytes: Uint8Array,
    public at: number
  ) {}

  byte(): number {
    const value = this.bytes[this.at];
    if (value === undefined) {
      throw new StackGuardError("the module ends inside an instruction or a section");
    }
    this.at += 1;
    return value;
  }

  uleb(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = this.byte();
      result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
      if ((byte & 0x80) === 0) {
        return result;
      }
    }
  }

  sleb(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = this.byte();
      result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
      if ((byte & 0x80) === 0) {
        return (byte & 0x40) !== 0 ? result - 2 ** shift : result;
      }
    }
  }

  skipLeb(): void {
    while ((this.byte() & 0x80) !== 0) {
      // the continuation bytes
    }
  }

  name(): string {
    const length = this.uleb();
    const text = new TextDecoder().decode(this.bytes.subarray(this.at, this.at + length));
    this.at += length;
    return text;
  }
}

interface Section {
  id: number;
  start: number;
  contentStart: number;
  end: number;
}

/** The immediates each opcode has: the core, bulk-memory, reference-type and sign-extension sets, as the hosts read them. */
function skipImmediates(reader: Reader, opcode: number): void {
  if (opcode === 0x02 || opcode === 0x03 || opcode === 0x04) {
    const kind = reader.bytes[reader.at];
    if (kind === 0x63 || kind === 0x64) {
      throw new StackGuardError("a block type outside the one-byte types");
    }
    reader.skipLeb();
  } else if ([0x0c, 0x0d, 0x10, 0x12, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x3f, 0x40, 0xd2].includes(opcode)) {
    reader.skipLeb();
  } else if (opcode === 0x11 || opcode === 0x13) {
    reader.skipLeb();
    reader.skipLeb();
  } else if (opcode >= 0x28 && opcode <= 0x3e) {
    const align = reader.uleb();
    if ((align & 0x40) !== 0) {
      reader.skipLeb();
    }
    reader.skipLeb();
  } else if (opcode === 0x41 || opcode === 0x42 || opcode === 0xd0) {
    reader.skipLeb();
  } else if (opcode === 0x43) {
    reader.at += 4;
  } else if (opcode === 0x44) {
    reader.at += 8;
  } else if (opcode === 0x0e) {
    const count = reader.uleb();
    for (let i = 0; i <= count; i += 1) {
      reader.skipLeb();
    }
  } else if (opcode === 0x1c) {
    const count = reader.uleb();
    for (let i = 0; i < count; i += 1) {
      if (!VALUE_TYPES.has(reader.byte())) {
        throw new StackGuardError("a select type outside the one-byte types");
      }
    }
  } else if (opcode === 0xfc) {
    const sub = reader.uleb();
    if (sub <= 7) {
      return;
    }
    if ([9, 11, 13, 15, 16, 17].includes(sub)) {
      reader.skipLeb();
    } else if ([8, 10, 12, 14].includes(sub)) {
      reader.skipLeb();
      reader.skipLeb();
    } else {
      throw new StackGuardError(`an unknown 0xfc instruction ${sub}`);
    }
  } else if (!(
    opcode === 0x00 ||
    opcode === 0x01 ||
    opcode === 0x05 ||
    opcode === 0x0b ||
    opcode === 0x0f ||
    opcode === 0x1a ||
    opcode === 0x1b ||
    opcode === 0xd1 ||
    (opcode >= 0x45 && opcode <= 0xc4)
  )) {
    throw new StackGuardError(`an instruction the rewrite does not know: 0x${opcode.toString(16)}`);
  }
}

/**
 * Rewrites `module` so every write of `__stack_pointer` is held to the floor plus {@link LEAF_ROOM} .. the top, a
 * write outside traps (`unreachable`, after setting the low-water global to 0), and every write in range lowers the
 * low-water global when it is lower. Throws {@link StackGuardError} for a module whose layout or code it cannot read.
 */
export function guardStack(module: Uint8Array): StackGuardedModule {
  if (module.length < 8 || MAGIC.some((byte, index) => module[index] !== byte)) {
    throw new StackGuardError("not a wasm module");
  }
  const sections: Section[] = [];
  const reader = new Reader(module, 8);
  while (reader.at < module.length) {
    const start = reader.at;
    const id = reader.byte();
    const size = reader.uleb();
    const contentStart = reader.at;
    const end = contentStart + size;
    if (end > module.length) {
      throw new StackGuardError("a section runs past the end of the module");
    }
    sections.push({ id, start, contentStart, end });
    reader.at = end;
  }
  const typeParams: number[] = [];
  const functionTypes: number[] = [];
  let importedGlobals = 0;
  const globalInits: Array<number | undefined> = [];
  const globalMutableI32: boolean[] = [];
  const globalNames = new Map<number, string>();
  let dataEnd = 0;
  for (const section of sections) {
    const r = new Reader(module, section.contentStart);
    if (section.id === TYPE) {
      const count = r.uleb();
      for (let i = 0; i < count; i += 1) {
        if (r.byte() !== 0x60) {
          throw new StackGuardError("a type that is not a plain function type");
        }
        const params = r.uleb();
        r.at += params;
        const results = r.uleb();
        r.at += results;
        typeParams.push(params);
      }
    } else if (section.id === IMPORT) {
      const count = r.uleb();
      for (let i = 0; i < count; i += 1) {
        r.name();
        r.name();
        const kind = r.byte();
        if (kind === 0) {
          r.skipLeb();
        } else if (kind === 1) {
          r.byte();
          const flags = r.byte();
          r.skipLeb();
          if ((flags & 1) !== 0) {
            r.skipLeb();
          }
        } else if (kind === 2) {
          const flags = r.byte();
          r.skipLeb();
          if ((flags & 1) !== 0) {
            r.skipLeb();
          }
        } else if (kind === 3) {
          importedGlobals += 1;
          r.at += 2;
        } else if (kind === 4) {
          r.byte();
          r.skipLeb();
        } else {
          throw new StackGuardError(`unknown import kind ${kind}`);
        }
      }
    } else if (section.id === FUNCTION) {
      const count = r.uleb();
      for (let i = 0; i < count; i += 1) {
        functionTypes.push(r.uleb());
      }
    } else if (section.id === GLOBAL) {
      const count = r.uleb();
      for (let i = 0; i < count; i += 1) {
        const kind = r.byte();
        const mutable = r.byte();
        const opcode = r.byte();
        let value: number | undefined;
        if (opcode === OP.i32Const) {
          value = r.sleb();
        } else if (opcode === OP.globalGet) {
          r.skipLeb();
        } else {
          throw new StackGuardError(`an unsupported constant expression 0x${opcode.toString(16)}`);
        }
        if (r.byte() !== OP.end) {
          throw new StackGuardError("a constant expression of more than one instruction");
        }
        globalInits.push(value);
        globalMutableI32.push(kind === I32 && mutable === 1);
      }
    } else if (section.id === DATA) {
      const count = r.uleb();
      for (let i = 0; i < count; i += 1) {
        const flags = r.uleb();
        let offset: number | undefined;
        if (flags === 0 || flags === 2) {
          if (flags === 2) {
            r.skipLeb();
          }
          if (r.byte() !== OP.i32Const) {
            throw new StackGuardError("a data segment whose offset is not a constant");
          }
          offset = r.sleb();
          if (r.byte() !== OP.end) {
            throw new StackGuardError("a data offset of more than one instruction");
          }
        } else if (flags !== 1) {
          throw new StackGuardError(`unknown data segment flags ${flags}`);
        }
        const size = r.uleb();
        r.at += size;
        if (offset !== undefined) {
          dataEnd = Math.max(dataEnd, offset + size);
        }
      }
    } else if (section.id === CUSTOM && r.name() === "name") {
      while (r.at < section.end) {
        const kind = r.byte();
        const size = r.uleb();
        const next = r.at + size;
        if (kind === 7) {
          const count = r.uleb();
          for (let i = 0; i < count; i += 1) {
            const index = r.uleb();
            globalNames.set(index, r.name());
          }
        }
        r.at = next;
      }
    }
  }
  let pointer = -1;
  for (const [index, name] of globalNames) {
    if (name === "__stack_pointer" && index >= importedGlobals) {
      pointer = index;
    }
  }
  const defined = pointer - importedGlobals;
  const top = pointer < 0 ? undefined : globalInits[defined];
  if (pointer < 0 || top === undefined || globalMutableI32[defined] !== true) {
    throw new StackGuardError("the module names no stack pointer that is a mutable i32 with a constant start");
  }
  const floor = top - STACK_SIZE;
  if (floor < dataEnd) {
    throw new StackGuardError("the stack's floor would sit inside the module's data");
  }
  const low = importedGlobals + globalInits.length;
  let checks = 0;
  const out: number[] = [...MAGIC];
  const emit = (id: number, contents: number[]): void => {
    out.push(id);
    append(out, uleb(contents.length));
    append(out, contents);
  };
  for (const section of sections) {
    const r = new Reader(module, section.contentStart);
    if (section.id === CUSTOM && r.name().startsWith(".debug_")) {
      continue;
    }
    if (section.id === GLOBAL) {
      const count = new Reader(module, section.contentStart);
      const n = count.uleb();
      emit(GLOBAL, [
        ...uleb(n + 1),
        ...module.subarray(count.at, section.end),
        I32,
        1,
        OP.i32Const,
        ...sleb(top),
        OP.end
      ]);
    } else if (section.id === EXPORT) {
      const count = new Reader(module, section.contentStart);
      const n = count.uleb();
      const name = [...new TextEncoder().encode(STACK_LOW_EXPORT)];
      emit(EXPORT, [
        ...uleb(n + 1),
        ...module.subarray(count.at, section.end),
        ...uleb(name.length),
        ...name,
        3,
        ...uleb(low)
      ]);
    } else if (section.id === CODE) {
      const bodies = r.uleb();
      if (bodies !== functionTypes.length) {
        throw new StackGuardError("the code and function sections differ in length");
      }
      const contents: number[] = [...uleb(bodies)];
      for (let index = 0; index < bodies; index += 1) {
        const size = r.uleb();
        const body = module.subarray(r.at, r.at + size);
        r.at += size;
        const params = typeParams[functionTypes[index] as number];
        if (params === undefined) {
          throw new StackGuardError("a function names a type the module does not have");
        }
        const rewritten = checkedBody(body, params, pointer, low, floor + LEAF_ROOM, top);
        checks += rewritten.sites;
        append(contents, uleb(rewritten.bytes.length));
        append(contents, rewritten.bytes);
      }
      emit(CODE, contents);
    } else {
      append(out, module.subarray(section.start, section.end));
    }
  }
  if (checks === 0) {
    throw new StackGuardError("the module's code never sets the stack pointer");
  }
  return { bytes: Uint8Array.from(out), floor, top, checks };
}

/** Pushes every byte of `source` onto `target`, without spreading it into one call. */
function append(target: number[], source: ArrayLike<number>): void {
  for (let i = 0; i < source.length; i += 1) {
    target.push(source[i] as number);
  }
}

function checkedBody(
  body: Uint8Array,
  params: number,
  pointer: number,
  lowest: number,
  low: number,
  top: number
): { bytes: number[]; sites: number } {
  const r = new Reader(body, 0);
  const groups = r.uleb();
  const localsStart = r.at;
  let declared = 0;
  for (let g = 0; g < groups; g += 1) {
    declared += r.uleb();
    if (!VALUE_TYPES.has(r.byte())) {
      throw new StackGuardError("a local of a type outside the one-byte types");
    }
  }
  const codeStart = r.at;
  const sites: Array<[number, number]> = [];
  let depth = 1;
  while (r.at < body.length) {
    const at = r.at;
    const opcode = r.byte();
    if (opcode === OP.end) {
      depth -= 1;
      if (depth === 0) {
        break;
      }
      continue;
    }
    if (opcode === 0x02 || opcode === 0x03 || opcode === 0x04) {
      depth += 1;
    }
    if (opcode === OP.globalSet) {
      const index = r.uleb();
      if (index === pointer) {
        sites.push([at, r.at]);
      }
      continue;
    }
    skipImmediates(r, opcode);
  }
  if (depth !== 0 || r.at !== body.length) {
    throw new StackGuardError("a function body does not end where its size says");
  }
  if (sites.length === 0) {
    const bytes: number[] = [];
    append(bytes, body);
    return { bytes, sites: 0 };
  }
  const scratch = params + declared;
  const s = uleb(scratch);
  const replacement = [
    OP.localTee,
    ...s,
    OP.i32Const,
    ...sleb(low),
    OP.i32Sub,
    OP.i32Const,
    ...sleb(top - low),
    OP.i32GtU,
    OP.if,
    OP.empty,
    OP.i32Const,
    0,
    OP.globalSet,
    ...uleb(lowest),
    OP.unreachable,
    OP.end,
    OP.localGet,
    ...s,
    OP.globalGet,
    ...uleb(lowest),
    OP.i32LtU,
    OP.if,
    OP.empty,
    OP.localGet,
    ...s,
    OP.globalSet,
    ...uleb(lowest),
    OP.end,
    OP.localGet,
    ...s,
    OP.globalSet,
    ...uleb(pointer)
  ];
  const bytes: number[] = [...uleb(groups + 1)];
  append(bytes, body.subarray(localsStart, codeStart));
  bytes.push(1, I32);
  let cursor = codeStart;
  for (const [begin, finish] of sites) {
    append(bytes, body.subarray(cursor, begin));
    append(bytes, replacement);
    cursor = finish;
  }
  append(bytes, body.subarray(cursor));
  return { bytes, sites: sites.length };
}
