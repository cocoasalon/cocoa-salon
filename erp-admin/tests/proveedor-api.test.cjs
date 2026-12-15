const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function compile(relativePath) {
  return ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    },
  ).outputText;
}

const errorSource = compile(
  "src/features/proveedores/errors/proveedor-service.error.ts",
);
const serviceSource = compile(
  "src/features/proveedores/services/proveedor-api.ts",
);

function loadService(response) {
  const errorExports = {};
  vm.runInNewContext(errorSource, { exports: errorExports });
  const exports = {};
  vm.runInNewContext(serviceSource, {
    exports,
    require(specifier) {
      assert.equal(specifier, "../errors/proveedor-service.error");
      return errorExports;
    },
    fetch: async () => response,
  });
  return { ...exports, ...errorExports };
}

test("preserves backend validation messages and field details on HTTP 400", async () => {
  const details = [
    { field: "email", errors: ["email must be an email"] },
    { field: "contactName", errors: ["contactName must be a string"] },
  ];
  const { requestProveedores, ProveedorServiceError } = loadService(
    Response.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Los datos enviados no son v\u00e1lidos",
          details,
        },
      },
      { status: 400 },
    ),
  );

  await assert.rejects(requestProveedores("/api/proveedores"), (error) => {
    assert.ok(error instanceof ProveedorServiceError);
    assert.equal(error.status, 400);
    assert.equal(error.message, "Los datos enviados no son v\u00e1lidos");
    assert.deepEqual(JSON.parse(JSON.stringify(error.payload)), {
      message: "Los datos enviados no son v\u00e1lidos",
      code: "VALIDATION_ERROR",
      details,
    });
    return true;
  });
});

test("preserves duplicate supplier conflict messages and codes on HTTP 409", async () => {
  const message = 'Ya existe un proveedor con el nombre "Cocoa"';
  const { requestProveedores, ProveedorServiceError } = loadService(
    Response.json(
      { success: false, error: { code: "CONFLICT", message } },
      { status: 409 },
    ),
  );

  await assert.rejects(requestProveedores("/api/proveedores"), (error) => {
    assert.ok(error instanceof ProveedorServiceError);
    assert.equal(error.status, 409);
    assert.equal(error.message, message);
    assert.equal(error.payload.code, "CONFLICT");
    return true;
  });
});

test("retains legacy root messages as strings and arrays", async () => {
  for (const message of ["Sin permiso", ["Nombre obligatorio", "Correo inv\u00e1lido"]]) {
    const { requestProveedores, ProveedorServiceError } = loadService(
      Response.json(
        { message, error: "Bad Request", statusCode: 400 },
        { status: 400 },
      ),
    );

    await assert.rejects(requestProveedores("/api/proveedores"), (error) => {
      assert.ok(error instanceof ProveedorServiceError);
      assert.equal(error.status, 400);
      assert.equal(error.message, Array.isArray(message) ? message.join(" ") : message);
      assert.deepEqual(JSON.parse(JSON.stringify(error.payload)), {
        message,
        error: "Bad Request",
        statusCode: 400,
      });
      return true;
    });
  }
});

test("ignores malformed field details while retaining valid ones", async () => {
  const { requestProveedores } = loadService(
    Response.json(
      {
        success: false,
        error: {
          message: "Datos inv\u00e1lidos",
          details: [
            null,
            { field: 2, errors: ["Invalid"] },
            { field: "phone", errors: "Invalid" },
            { field: "phone", errors: [false] },
            { field: "email", errors: ["Invalid email"] },
          ],
        },
      },
      { status: 400 },
    ),
  );

  await assert.rejects(requestProveedores("/api/proveedores"), (error) => {
    assert.deepEqual(JSON.parse(JSON.stringify(error.payload.details)), [
      { field: "email", errors: ["Invalid email"] },
    ]);
    return true;
  });
});

test("returns successful HTTP 204 without parsing an empty body", async () => {
  let reads = 0;
  const response = {
    ok: true,
    status: 204,
    json: async () => {
      reads++;
      throw new Error("Empty body");
    },
  };
  const { requestProveedores } = loadService(response);
  const result = await requestProveedores("/api/proveedores/id", { method: "DELETE" });

  assert.equal(result.response, response);
  assert.equal(result.body, null);
  assert.equal(reads, 0);
});
