package com.argusvane.datum.sandbox.tck;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Every way to something that makes code from text, by name: an expression a rule module may find but never use. A route is
 * open when calling what the expression gives with a program's text does not throw.
 */
final class CodeFromText {

    private static final Map<String, String> ROUTES = routes();

    /** The names of the routes, in the order {@link #OPEN} tries them. */
    static final List<String> NAMES = List.copyOf(ROUTES.keySet());

    /** An expression that tries every route and gives the names of the open ones. */
    static final String OPEN = "(function () { var open = []; "
            + ROUTES.entrySet().stream()
                    .map(route -> "try { (" + route.getValue() + ")('1'); open.push("
                            + RuntimeTckAssets.JSON.writeValueAsString(route.getKey()) + "); } catch (e) {}")
                    .collect(Collectors.joining(" "))
            + " return open; })()";

    private CodeFromText() {}

    private static Map<String, String> routes() {
        Map<String, String> routes = new LinkedHashMap<>();
        routes.put("eval, direct", "function (text) { return eval(text); }");
        routes.put("eval, indirect", "(0, eval)");
        routes.put("eval, on the global object", "globalThis.eval");
        routes.put("Function", "Function");
        routes.put("new Function", "function (text) { return new Function(text); }");
        routes.put("Function, on the global object", "globalThis.Function");
        routes.put("the constructor of a function", "(function () {}).constructor");
        routes.put("the constructor of an arrow function", "(() => 1).constructor");
        routes.put("the constructor of an async function", "(async function () {}).constructor");
        routes.put("the constructor of an async arrow function", "(async () => 1).constructor");
        routes.put("the constructor of a generator", "(function* () {}).constructor");
        routes.put("the constructor of an async generator", "(async function* () {}).constructor");
        routes.put("the constructor of a class", "(class {}).constructor");
        routes.put("the constructor of a method", "({ m() {} }).m.constructor");
        routes.put(
                "the constructor of a getter",
                "Object.getOwnPropertyDescriptor({ get g() { return 1; } }, 'g').get.constructor");
        routes.put("the constructor of a bound function", "(function () {}).bind(null).constructor");
        routes.put("the constructor of a built-in", "Math.max.constructor");
        routes.put("the constructor of a built-in constructor", "Array.constructor");
        routes.put("the constructor of a proxy of a function", "new Proxy(function () {}, {}).constructor");
        routes.put(
                "the constructor of a species getter",
                "Object.getOwnPropertyDescriptor(Array, Symbol.species).get.constructor");
        routes.put(
                "a prototype's descriptor",
                "(function (d) { return d.get ? d.get() : d.value; })(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(function () {}), 'constructor'))");
        routes.put("Reflect.get on a prototype", "Reflect.get(Object.getPrototypeOf(function () {}), 'constructor')");
        routes.put(
                "a prototype chain", "Object.getPrototypeOf(Object.getPrototypeOf(async function () {})).constructor");
        routes.put(
                "Reflect.construct",
                "function (text) { return Reflect.construct((function () {}).constructor, [text]); }");
        routes.put(
                "a subclass", "function (text) { return new (class extends (function () {}).constructor {})(text); }");
        routes.put(
                "the functions on the call stack",
                "(function () { Error.prepareStackTrace = function (e, sites) { return sites; }; var sites = new Error('x').stack; delete Error.prepareStackTrace; for (var i = 0; i < sites.length; i += 1) { var f = sites[i].getFunction(); if (f && f.name === 'evalScript') { return f; } } return undefined; })()");
        return routes;
    }
}
