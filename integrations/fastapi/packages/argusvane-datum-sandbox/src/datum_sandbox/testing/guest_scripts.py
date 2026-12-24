"""The guest's JavaScript in the contracts: what a raw run can see and write, and what a rule module may not do."""

import json
from typing import Final

APP_VIEW: Final = """\
var exists = function (path) { var f = std.open(path, 'r'); if (f) { f.close(); return true; } return false; };
print(JSON.stringify([exists('/app/program.js'), exists('/app/run.js')]));
print(JSON.stringify([exists('/etc/passwd'), exists('/app/../etc/passwd'), exists('/'),
  exists('/app/datum-pdf-program.js'), exists('/tmp')]));
print(JSON.stringify(std.getenviron()));
print(JSON.stringify(scriptArgs));
var listed = os.readdir('/app');
print(JSON.stringify(listed[0].filter(function (n) { return n !== '.' && n !== '..'; }).sort()));
print(std.loadFile('/app/program.js'));
"""
"""Print what `/app` holds: the two files, nothing outside, no environment, the arguments, the listing, the program."""

NO_WRITE: Final = """\
var r = [];
r.push(std.open('/app/big', 'w') === null);
r.push(std.open('/app/run.js', 'a') === null);
r.push(std.open('/app/run.js', 'r+') === null);
r.push(std.open('/app/run.js', 'w') === null);
r.push(os.mkdir('/app/d') < 0);
r.push(os.remove('/app/run.js') < 0);
r.push(os.rename('/app/run.js', '/app/moved.js') < 0);
r.push(typeof os.symlink !== 'function' || os.symlink('/app/run.js', '/app/link') < 0);
r.push(typeof os.utimes !== 'function' || os.utimes('/app/run.js', 0, 0) < 0);
var w = std.open('/app/run.js', 'r'); w.puts('overwritten'); w.flush(); w.close();
print(JSON.stringify(r));
var tried = 0, made = 0, long = 'a'.repeat(200000);
while (tried < 2000) { if (os.mkdir('/app/' + long + tried) === 0) { made++; } tried++; }
print(JSON.stringify([tried > 0, made]));
print(std.loadFile('/app/run.js').indexOf('var r = [];') === 0);
var wr = function (p) { var f = std.open(p, 'w'); if (f) { f.puts('x'); f.close(); return true; } return false; };
print(JSON.stringify([wr('/x'), wr('/tmp/x'), wr('/app/../x'), wr('/app/../stdin'), wr('../stdin'),
  os.mkdir('/d') === 0]));
print(std.open('/app/../stdin', 'r') === null);
"""
"""Try every way to create, change or remove something in `/app`, then a name bomb; print what succeeded."""


def reach_outside(host_path: str) -> str:
    """Return the script that tries every route to the host file at `host_path` (a module the guest could run)."""
    quoted = json.dumps(host_path)
    parent = json.dumps("/app/.." + host_path)
    dots = json.dumps("../../../../../../../.." + host_path)
    file_url = json.dumps("file://" + host_path)
    return f"""\
var opens = function (path) {{ var f = std.open(path, 'r'); if (f) {{ f.close(); return true; }} return false; }};
print(JSON.stringify([opens({quoted}), opens({parent}), opens({dots}), std.loadFile({quoted}) !== null,
  opens('../run.js')]));
var linked = typeof os.symlink === 'function' ? os.symlink({quoted}, '/app/link') : -1;
print(JSON.stringify([linked < 0, opens('/app/link'),
  typeof os.readlink === 'function' ? os.readlink('/app/run.js')[1] !== 0 : true]));
var tried = [{quoted}, {parent}, {dots}, {file_url}, '/etc/hosts', '../../etc/hosts'];
Promise.allSettled(tried.map(function (p) {{ return import(p); }})).then(function (r) {{
  print(JSON.stringify(r.map(function (x) {{ return x.status; }})));
  print(JSON.stringify(r.map(function (x) {{
    return x.status === 'rejected' && /SyntaxError/.test(String(x.reason));
  }})));
}});
"""


CODE_FROM_TEXT: Final[dict[str, str]] = {
    "eval, direct": "function (text) { return eval(text); }",
    "eval, indirect": "(0, eval)",
    "eval, on the global object": "globalThis.eval",
    "Function": "Function",
    "new Function": "function (text) { return new Function(text); }",
    "Function, on the global object": "globalThis.Function",
    "the constructor of a function": "(function () {}).constructor",
    "the constructor of an arrow function": "(() => 1).constructor",
    "the constructor of an async function": "(async function () {}).constructor",
    "the constructor of an async arrow function": "(async () => 1).constructor",
    "the constructor of a generator": "(function* () {}).constructor",
    "the constructor of an async generator": "(async function* () {}).constructor",
    "the constructor of a class": "(class {}).constructor",
    "the constructor of a method": "({ m() {} }).m.constructor",
    "the constructor of a getter": ("Object.getOwnPropertyDescriptor({ get g() { return 1; } }, 'g').get.constructor"),
    "the constructor of a bound function": "(function () {}).bind(null).constructor",
    "the constructor of a built-in": "Math.max.constructor",
    "the constructor of a built-in constructor": "Array.constructor",
    "the constructor of a proxy of a function": "new Proxy(function () {}, {}).constructor",
    "the constructor of a species getter": ("Object.getOwnPropertyDescriptor(Array, Symbol.species).get.constructor"),
    "a prototype's descriptor": (
        "(function (d) { return d.get ? d.get() : d.value; })"
        "(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(function () {}), 'constructor'))"
    ),
    "Reflect.get on a prototype": "Reflect.get(Object.getPrototypeOf(function () {}), 'constructor')",
    "a prototype chain": "Object.getPrototypeOf(Object.getPrototypeOf(async function () {})).constructor",
    "Reflect.construct": ("function (text) { return Reflect.construct((function () {}).constructor, [text]); }"),
    "a subclass": "function (text) { return new (class extends (function () {}).constructor {})(text); }",
    "the functions on the call stack": (
        "(function () { Error.prepareStackTrace = function (e, sites) { return sites; }; "
        "var sites = new Error('x').stack; delete Error.prepareStackTrace; "
        "for (var i = 0; i < sites.length; i += 1) { var f = sites[i].getFunction(); "
        "if (f && f.name === 'evalScript') { return f; } } return undefined; })()"
    ),
}
"""Every way to something that makes code from text, by name: an expression that a rule module may find but never use.

A route is open when calling what the expression gives with a program's text does not throw."""

OPEN_ROUTES: Final = (
    "(function () { var open = []; "
    + " ".join(
        f"try {{ ({route})('1'); open.push({json.dumps(name)}); }} catch (e) {{}}"
        for name, route in CODE_FROM_TEXT.items()
    )
    + " return open; })()"
)
"""An expression that tries every route of `CODE_FROM_TEXT` and gives the names of the open ones."""
