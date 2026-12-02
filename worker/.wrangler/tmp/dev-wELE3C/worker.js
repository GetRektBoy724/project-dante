var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/external.js
var external_exports = {};
__export(external_exports, {
  BRAND: () => BRAND,
  DIRTY: () => DIRTY,
  EMPTY_PATH: () => EMPTY_PATH,
  INVALID: () => INVALID,
  NEVER: () => NEVER,
  OK: () => OK,
  ParseStatus: () => ParseStatus,
  Schema: () => ZodType,
  ZodAny: () => ZodAny,
  ZodArray: () => ZodArray,
  ZodBigInt: () => ZodBigInt,
  ZodBoolean: () => ZodBoolean,
  ZodBranded: () => ZodBranded,
  ZodCatch: () => ZodCatch,
  ZodDate: () => ZodDate,
  ZodDefault: () => ZodDefault,
  ZodDiscriminatedUnion: () => ZodDiscriminatedUnion,
  ZodEffects: () => ZodEffects,
  ZodEnum: () => ZodEnum,
  ZodError: () => ZodError,
  ZodFirstPartyTypeKind: () => ZodFirstPartyTypeKind,
  ZodFunction: () => ZodFunction,
  ZodIntersection: () => ZodIntersection,
  ZodIssueCode: () => ZodIssueCode,
  ZodLazy: () => ZodLazy,
  ZodLiteral: () => ZodLiteral,
  ZodMap: () => ZodMap,
  ZodNaN: () => ZodNaN,
  ZodNativeEnum: () => ZodNativeEnum,
  ZodNever: () => ZodNever,
  ZodNull: () => ZodNull,
  ZodNullable: () => ZodNullable,
  ZodNumber: () => ZodNumber,
  ZodObject: () => ZodObject,
  ZodOptional: () => ZodOptional,
  ZodParsedType: () => ZodParsedType,
  ZodPipeline: () => ZodPipeline,
  ZodPromise: () => ZodPromise,
  ZodReadonly: () => ZodReadonly,
  ZodRecord: () => ZodRecord,
  ZodSchema: () => ZodType,
  ZodSet: () => ZodSet,
  ZodString: () => ZodString,
  ZodSymbol: () => ZodSymbol,
  ZodTransformer: () => ZodEffects,
  ZodTuple: () => ZodTuple,
  ZodType: () => ZodType,
  ZodUndefined: () => ZodUndefined,
  ZodUnion: () => ZodUnion,
  ZodUnknown: () => ZodUnknown,
  ZodVoid: () => ZodVoid,
  addIssueToContext: () => addIssueToContext,
  any: () => anyType,
  array: () => arrayType,
  bigint: () => bigIntType,
  boolean: () => booleanType,
  coerce: () => coerce,
  custom: () => custom,
  date: () => dateType,
  datetimeRegex: () => datetimeRegex,
  defaultErrorMap: () => en_default,
  discriminatedUnion: () => discriminatedUnionType,
  effect: () => effectsType,
  enum: () => enumType,
  function: () => functionType,
  getErrorMap: () => getErrorMap,
  getParsedType: () => getParsedType,
  instanceof: () => instanceOfType,
  intersection: () => intersectionType,
  isAborted: () => isAborted,
  isAsync: () => isAsync,
  isDirty: () => isDirty,
  isValid: () => isValid,
  late: () => late,
  lazy: () => lazyType,
  literal: () => literalType,
  makeIssue: () => makeIssue,
  map: () => mapType,
  nan: () => nanType,
  nativeEnum: () => nativeEnumType,
  never: () => neverType,
  null: () => nullType,
  nullable: () => nullableType,
  number: () => numberType,
  object: () => objectType,
  objectUtil: () => objectUtil,
  oboolean: () => oboolean,
  onumber: () => onumber,
  optional: () => optionalType,
  ostring: () => ostring,
  pipeline: () => pipelineType,
  preprocess: () => preprocessType,
  promise: () => promiseType,
  quotelessJson: () => quotelessJson,
  record: () => recordType,
  set: () => setType,
  setErrorMap: () => setErrorMap,
  strictObject: () => strictObjectType,
  string: () => stringType,
  symbol: () => symbolType,
  transformer: () => effectsType,
  tuple: () => tupleType,
  undefined: () => undefinedType,
  union: () => unionType,
  unknown: () => unknownType,
  util: () => util,
  void: () => voidType
});

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/helpers/util.js
var util;
(function(util2) {
  util2.assertEqual = (_) => {
  };
  function assertIs(_arg) {
  }
  __name(assertIs, "assertIs");
  util2.assertIs = assertIs;
  function assertNever(_x) {
    throw new Error();
  }
  __name(assertNever, "assertNever");
  util2.assertNever = assertNever;
  util2.arrayToEnum = (items) => {
    const obj = {};
    for (const item of items) {
      obj[item] = item;
    }
    return obj;
  };
  util2.getValidEnumValues = (obj) => {
    const validKeys = util2.objectKeys(obj).filter((k) => typeof obj[obj[k]] !== "number");
    const filtered = {};
    for (const k of validKeys) {
      filtered[k] = obj[k];
    }
    return util2.objectValues(filtered);
  };
  util2.objectValues = (obj) => {
    return util2.objectKeys(obj).map(function(e) {
      return obj[e];
    });
  };
  util2.objectKeys = typeof Object.keys === "function" ? (obj) => Object.keys(obj) : (object) => {
    const keys = [];
    for (const key in object) {
      if (Object.prototype.hasOwnProperty.call(object, key)) {
        keys.push(key);
      }
    }
    return keys;
  };
  util2.find = (arr, checker) => {
    for (const item of arr) {
      if (checker(item))
        return item;
    }
    return void 0;
  };
  util2.isInteger = typeof Number.isInteger === "function" ? (val) => Number.isInteger(val) : (val) => typeof val === "number" && Number.isFinite(val) && Math.floor(val) === val;
  function joinValues(array, separator = " | ") {
    return array.map((val) => typeof val === "string" ? `'${val}'` : val).join(separator);
  }
  __name(joinValues, "joinValues");
  util2.joinValues = joinValues;
  util2.jsonStringifyReplacer = (_, value) => {
    if (typeof value === "bigint") {
      return value.toString();
    }
    return value;
  };
})(util || (util = {}));
var objectUtil;
(function(objectUtil2) {
  objectUtil2.mergeShapes = (first, second) => {
    return {
      ...first,
      ...second
      // second overwrites first
    };
  };
})(objectUtil || (objectUtil = {}));
var ZodParsedType = util.arrayToEnum([
  "string",
  "nan",
  "number",
  "integer",
  "float",
  "boolean",
  "date",
  "bigint",
  "symbol",
  "function",
  "undefined",
  "null",
  "array",
  "object",
  "unknown",
  "promise",
  "void",
  "never",
  "map",
  "set"
]);
var getParsedType = /* @__PURE__ */ __name((data) => {
  const t = typeof data;
  switch (t) {
    case "undefined":
      return ZodParsedType.undefined;
    case "string":
      return ZodParsedType.string;
    case "number":
      return Number.isNaN(data) ? ZodParsedType.nan : ZodParsedType.number;
    case "boolean":
      return ZodParsedType.boolean;
    case "function":
      return ZodParsedType.function;
    case "bigint":
      return ZodParsedType.bigint;
    case "symbol":
      return ZodParsedType.symbol;
    case "object":
      if (Array.isArray(data)) {
        return ZodParsedType.array;
      }
      if (data === null) {
        return ZodParsedType.null;
      }
      if (data.then && typeof data.then === "function" && data.catch && typeof data.catch === "function") {
        return ZodParsedType.promise;
      }
      if (typeof Map !== "undefined" && data instanceof Map) {
        return ZodParsedType.map;
      }
      if (typeof Set !== "undefined" && data instanceof Set) {
        return ZodParsedType.set;
      }
      if (typeof Date !== "undefined" && data instanceof Date) {
        return ZodParsedType.date;
      }
      return ZodParsedType.object;
    default:
      return ZodParsedType.unknown;
  }
}, "getParsedType");

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/ZodError.js
var ZodIssueCode = util.arrayToEnum([
  "invalid_type",
  "invalid_literal",
  "custom",
  "invalid_union",
  "invalid_union_discriminator",
  "invalid_enum_value",
  "unrecognized_keys",
  "invalid_arguments",
  "invalid_return_type",
  "invalid_date",
  "invalid_string",
  "too_small",
  "too_big",
  "invalid_intersection_types",
  "not_multiple_of",
  "not_finite"
]);
var quotelessJson = /* @__PURE__ */ __name((obj) => {
  const json2 = JSON.stringify(obj, null, 2);
  return json2.replace(/"([^"]+)":/g, "$1:");
}, "quotelessJson");
var ZodError = class _ZodError extends Error {
  static {
    __name(this, "ZodError");
  }
  get errors() {
    return this.issues;
  }
  constructor(issues) {
    super();
    this.issues = [];
    this.addIssue = (sub) => {
      this.issues = [...this.issues, sub];
    };
    this.addIssues = (subs = []) => {
      this.issues = [...this.issues, ...subs];
    };
    const actualProto = new.target.prototype;
    if (Object.setPrototypeOf) {
      Object.setPrototypeOf(this, actualProto);
    } else {
      this.__proto__ = actualProto;
    }
    this.name = "ZodError";
    this.issues = issues;
  }
  format(_mapper) {
    const mapper = _mapper || function(issue) {
      return issue.message;
    };
    const fieldErrors = { _errors: [] };
    const processError = /* @__PURE__ */ __name((error) => {
      for (const issue of error.issues) {
        if (issue.code === "invalid_union") {
          issue.unionErrors.map(processError);
        } else if (issue.code === "invalid_return_type") {
          processError(issue.returnTypeError);
        } else if (issue.code === "invalid_arguments") {
          processError(issue.argumentsError);
        } else if (issue.path.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < issue.path.length) {
            const el = issue.path[i];
            const terminal = i === issue.path.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    }, "processError");
    processError(this);
    return fieldErrors;
  }
  static assert(value) {
    if (!(value instanceof _ZodError)) {
      throw new Error(`Not a ZodError: ${value}`);
    }
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, util.jsonStringifyReplacer, 2);
  }
  get isEmpty() {
    return this.issues.length === 0;
  }
  flatten(mapper = (issue) => issue.message) {
    const fieldErrors = {};
    const formErrors = [];
    for (const sub of this.issues) {
      if (sub.path.length > 0) {
        const firstEl = sub.path[0];
        fieldErrors[firstEl] = fieldErrors[firstEl] || [];
        fieldErrors[firstEl].push(mapper(sub));
      } else {
        formErrors.push(mapper(sub));
      }
    }
    return { formErrors, fieldErrors };
  }
  get formErrors() {
    return this.flatten();
  }
};
ZodError.create = (issues) => {
  const error = new ZodError(issues);
  return error;
};

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/locales/en.js
var errorMap = /* @__PURE__ */ __name((issue, _ctx) => {
  let message;
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === ZodParsedType.undefined) {
        message = "Required";
      } else {
        message = `Expected ${issue.expected}, received ${issue.received}`;
      }
      break;
    case ZodIssueCode.invalid_literal:
      message = `Invalid literal value, expected ${JSON.stringify(issue.expected, util.jsonStringifyReplacer)}`;
      break;
    case ZodIssueCode.unrecognized_keys:
      message = `Unrecognized key(s) in object: ${util.joinValues(issue.keys, ", ")}`;
      break;
    case ZodIssueCode.invalid_union:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_union_discriminator:
      message = `Invalid discriminator value. Expected ${util.joinValues(issue.options)}`;
      break;
    case ZodIssueCode.invalid_enum_value:
      message = `Invalid enum value. Expected ${util.joinValues(issue.options)}, received '${issue.received}'`;
      break;
    case ZodIssueCode.invalid_arguments:
      message = `Invalid function arguments`;
      break;
    case ZodIssueCode.invalid_return_type:
      message = `Invalid function return type`;
      break;
    case ZodIssueCode.invalid_date:
      message = `Invalid date`;
      break;
    case ZodIssueCode.invalid_string:
      if (typeof issue.validation === "object") {
        if ("includes" in issue.validation) {
          message = `Invalid input: must include "${issue.validation.includes}"`;
          if (typeof issue.validation.position === "number") {
            message = `${message} at one or more positions greater than or equal to ${issue.validation.position}`;
          }
        } else if ("startsWith" in issue.validation) {
          message = `Invalid input: must start with "${issue.validation.startsWith}"`;
        } else if ("endsWith" in issue.validation) {
          message = `Invalid input: must end with "${issue.validation.endsWith}"`;
        } else {
          util.assertNever(issue.validation);
        }
      } else if (issue.validation !== "regex") {
        message = `Invalid ${issue.validation}`;
      } else {
        message = "Invalid";
      }
      break;
    case ZodIssueCode.too_small:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `more than`} ${issue.minimum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `over`} ${issue.minimum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "bigint")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${new Date(Number(issue.minimum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.too_big:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `less than`} ${issue.maximum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `under`} ${issue.maximum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "bigint")
        message = `BigInt must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly` : issue.inclusive ? `smaller than or equal to` : `smaller than`} ${new Date(Number(issue.maximum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.custom:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_intersection_types:
      message = `Intersection results could not be merged`;
      break;
    case ZodIssueCode.not_multiple_of:
      message = `Number must be a multiple of ${issue.multipleOf}`;
      break;
    case ZodIssueCode.not_finite:
      message = "Number must be finite";
      break;
    default:
      message = _ctx.defaultError;
      util.assertNever(issue);
  }
  return { message };
}, "errorMap");
var en_default = errorMap;

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/errors.js
var overrideErrorMap = en_default;
function setErrorMap(map) {
  overrideErrorMap = map;
}
__name(setErrorMap, "setErrorMap");
function getErrorMap() {
  return overrideErrorMap;
}
__name(getErrorMap, "getErrorMap");

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/helpers/parseUtil.js
var makeIssue = /* @__PURE__ */ __name((params) => {
  const { data, path, errorMaps, issueData } = params;
  const fullPath = [...path, ...issueData.path || []];
  const fullIssue = {
    ...issueData,
    path: fullPath
  };
  if (issueData.message !== void 0) {
    return {
      ...issueData,
      path: fullPath,
      message: issueData.message
    };
  }
  let errorMessage = "";
  const maps = errorMaps.filter((m) => !!m).slice().reverse();
  for (const map of maps) {
    errorMessage = map(fullIssue, { data, defaultError: errorMessage }).message;
  }
  return {
    ...issueData,
    path: fullPath,
    message: errorMessage
  };
}, "makeIssue");
var EMPTY_PATH = [];
function addIssueToContext(ctx, issueData) {
  const overrideMap = getErrorMap();
  const issue = makeIssue({
    issueData,
    data: ctx.data,
    path: ctx.path,
    errorMaps: [
      ctx.common.contextualErrorMap,
      // contextual error map is first priority
      ctx.schemaErrorMap,
      // then schema-bound map if available
      overrideMap,
      // then global override map
      overrideMap === en_default ? void 0 : en_default
      // then global default map
    ].filter((x) => !!x)
  });
  ctx.common.issues.push(issue);
}
__name(addIssueToContext, "addIssueToContext");
var ParseStatus = class _ParseStatus {
  static {
    __name(this, "ParseStatus");
  }
  constructor() {
    this.value = "valid";
  }
  dirty() {
    if (this.value === "valid")
      this.value = "dirty";
  }
  abort() {
    if (this.value !== "aborted")
      this.value = "aborted";
  }
  static mergeArray(status, results) {
    const arrayValue = [];
    for (const s of results) {
      if (s.status === "aborted")
        return INVALID;
      if (s.status === "dirty")
        status.dirty();
      arrayValue.push(s.value);
    }
    return { status: status.value, value: arrayValue };
  }
  static async mergeObjectAsync(status, pairs) {
    const syncPairs = [];
    for (const pair of pairs) {
      const key = await pair.key;
      const value = await pair.value;
      syncPairs.push({
        key,
        value
      });
    }
    return _ParseStatus.mergeObjectSync(status, syncPairs);
  }
  static mergeObjectSync(status, pairs) {
    const finalObject = {};
    for (const pair of pairs) {
      const { key, value } = pair;
      if (key.status === "aborted")
        return INVALID;
      if (value.status === "aborted")
        return INVALID;
      if (key.status === "dirty")
        status.dirty();
      if (value.status === "dirty")
        status.dirty();
      if (key.value !== "__proto__" && (typeof value.value !== "undefined" || pair.alwaysSet)) {
        finalObject[key.value] = value.value;
      }
    }
    return { status: status.value, value: finalObject };
  }
};
var INVALID = Object.freeze({
  status: "aborted"
});
var DIRTY = /* @__PURE__ */ __name((value) => ({ status: "dirty", value }), "DIRTY");
var OK = /* @__PURE__ */ __name((value) => ({ status: "valid", value }), "OK");
var isAborted = /* @__PURE__ */ __name((x) => x.status === "aborted", "isAborted");
var isDirty = /* @__PURE__ */ __name((x) => x.status === "dirty", "isDirty");
var isValid = /* @__PURE__ */ __name((x) => x.status === "valid", "isValid");
var isAsync = /* @__PURE__ */ __name((x) => typeof Promise !== "undefined" && x instanceof Promise, "isAsync");

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/helpers/errorUtil.js
var errorUtil;
(function(errorUtil2) {
  errorUtil2.errToObj = (message) => typeof message === "string" ? { message } : message || {};
  errorUtil2.toString = (message) => typeof message === "string" ? message : message?.message;
})(errorUtil || (errorUtil = {}));

// ../node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/types.js
var ParseInputLazyPath = class {
  static {
    __name(this, "ParseInputLazyPath");
  }
  constructor(parent, value, path, key) {
    this._cachedPath = [];
    this.parent = parent;
    this.data = value;
    this._path = path;
    this._key = key;
  }
  get path() {
    if (!this._cachedPath.length) {
      if (Array.isArray(this._key)) {
        this._cachedPath.push(...this._path, ...this._key);
      } else {
        this._cachedPath.push(...this._path, this._key);
      }
    }
    return this._cachedPath;
  }
};
var handleResult = /* @__PURE__ */ __name((ctx, result) => {
  if (isValid(result)) {
    return { success: true, data: result.value };
  } else {
    if (!ctx.common.issues.length) {
      throw new Error("Validation failed but no issues detected.");
    }
    return {
      success: false,
      get error() {
        if (this._error)
          return this._error;
        const error = new ZodError(ctx.common.issues);
        this._error = error;
        return this._error;
      }
    };
  }
}, "handleResult");
function processCreateParams(params) {
  if (!params)
    return {};
  const { errorMap: errorMap2, invalid_type_error, required_error, description } = params;
  if (errorMap2 && (invalid_type_error || required_error)) {
    throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);
  }
  if (errorMap2)
    return { errorMap: errorMap2, description };
  const customMap = /* @__PURE__ */ __name((iss, ctx) => {
    const { message } = params;
    if (iss.code === "invalid_enum_value") {
      return { message: message ?? ctx.defaultError };
    }
    if (typeof ctx.data === "undefined") {
      return { message: message ?? required_error ?? ctx.defaultError };
    }
    if (iss.code !== "invalid_type")
      return { message: ctx.defaultError };
    return { message: message ?? invalid_type_error ?? ctx.defaultError };
  }, "customMap");
  return { errorMap: customMap, description };
}
__name(processCreateParams, "processCreateParams");
var ZodType = class {
  static {
    __name(this, "ZodType");
  }
  get description() {
    return this._def.description;
  }
  _getType(input) {
    return getParsedType(input.data);
  }
  _getOrReturnCtx(input, ctx) {
    return ctx || {
      common: input.parent.common,
      data: input.data,
      parsedType: getParsedType(input.data),
      schemaErrorMap: this._def.errorMap,
      path: input.path,
      parent: input.parent
    };
  }
  _processInputParams(input) {
    return {
      status: new ParseStatus(),
      ctx: {
        common: input.parent.common,
        data: input.data,
        parsedType: getParsedType(input.data),
        schemaErrorMap: this._def.errorMap,
        path: input.path,
        parent: input.parent
      }
    };
  }
  _parseSync(input) {
    const result = this._parse(input);
    if (isAsync(result)) {
      throw new Error("Synchronous parse encountered promise.");
    }
    return result;
  }
  _parseAsync(input) {
    const result = this._parse(input);
    return Promise.resolve(result);
  }
  parse(data, params) {
    const result = this.safeParse(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  safeParse(data, params) {
    const ctx = {
      common: {
        issues: [],
        async: params?.async ?? false,
        contextualErrorMap: params?.errorMap
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const result = this._parseSync({ data, path: ctx.path, parent: ctx });
    return handleResult(ctx, result);
  }
  "~validate"(data) {
    const ctx = {
      common: {
        issues: [],
        async: !!this["~standard"].async
      },
      path: [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    if (!this["~standard"].async) {
      try {
        const result = this._parseSync({ data, path: [], parent: ctx });
        return isValid(result) ? {
          value: result.value
        } : {
          issues: ctx.common.issues
        };
      } catch (err) {
        if (err?.message?.toLowerCase()?.includes("encountered")) {
          this["~standard"].async = true;
        }
        ctx.common = {
          issues: [],
          async: true
        };
      }
    }
    return this._parseAsync({ data, path: [], parent: ctx }).then((result) => isValid(result) ? {
      value: result.value
    } : {
      issues: ctx.common.issues
    });
  }
  async parseAsync(data, params) {
    const result = await this.safeParseAsync(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  async safeParseAsync(data, params) {
    const ctx = {
      common: {
        issues: [],
        contextualErrorMap: params?.errorMap,
        async: true
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const maybeAsyncResult = this._parse({ data, path: ctx.path, parent: ctx });
    const result = await (isAsync(maybeAsyncResult) ? maybeAsyncResult : Promise.resolve(maybeAsyncResult));
    return handleResult(ctx, result);
  }
  refine(check, message) {
    const getIssueProperties = /* @__PURE__ */ __name((val) => {
      if (typeof message === "string" || typeof message === "undefined") {
        return { message };
      } else if (typeof message === "function") {
        return message(val);
      } else {
        return message;
      }
    }, "getIssueProperties");
    return this._refinement((val, ctx) => {
      const result = check(val);
      const setError = /* @__PURE__ */ __name(() => ctx.addIssue({
        code: ZodIssueCode.custom,
        ...getIssueProperties(val)
      }), "setError");
      if (typeof Promise !== "undefined" && result instanceof Promise) {
        return result.then((data) => {
          if (!data) {
            setError();
            return false;
          } else {
            return true;
          }
        });
      }
      if (!result) {
        setError();
        return false;
      } else {
        return true;
      }
    });
  }
  refinement(check, refinementData) {
    return this._refinement((val, ctx) => {
      if (!check(val)) {
        ctx.addIssue(typeof refinementData === "function" ? refinementData(val, ctx) : refinementData);
        return false;
      } else {
        return true;
      }
    });
  }
  _refinement(refinement) {
    return new ZodEffects({
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "refinement", refinement }
    });
  }
  superRefine(refinement) {
    return this._refinement(refinement);
  }
  constructor(def) {
    this.spa = this.safeParseAsync;
    this._def = def;
    this.parse = this.parse.bind(this);
    this.safeParse = this.safeParse.bind(this);
    this.parseAsync = this.parseAsync.bind(this);
    this.safeParseAsync = this.safeParseAsync.bind(this);
    this.spa = this.spa.bind(this);
    this.refine = this.refine.bind(this);
    this.refinement = this.refinement.bind(this);
    this.superRefine = this.superRefine.bind(this);
    this.optional = this.optional.bind(this);
    this.nullable = this.nullable.bind(this);
    this.nullish = this.nullish.bind(this);
    this.array = this.array.bind(this);
    this.promise = this.promise.bind(this);
    this.or = this.or.bind(this);
    this.and = this.and.bind(this);
    this.transform = this.transform.bind(this);
    this.brand = this.brand.bind(this);
    this.default = this.default.bind(this);
    this.catch = this.catch.bind(this);
    this.describe = this.describe.bind(this);
    this.pipe = this.pipe.bind(this);
    this.readonly = this.readonly.bind(this);
    this.isNullable = this.isNullable.bind(this);
    this.isOptional = this.isOptional.bind(this);
    this["~standard"] = {
      version: 1,
      vendor: "zod",
      validate: /* @__PURE__ */ __name((data) => this["~validate"](data), "validate")
    };
  }
  optional() {
    return ZodOptional.create(this, this._def);
  }
  nullable() {
    return ZodNullable.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return ZodArray.create(this);
  }
  promise() {
    return ZodPromise.create(this, this._def);
  }
  or(option) {
    return ZodUnion.create([this, option], this._def);
  }
  and(incoming) {
    return ZodIntersection.create(this, incoming, this._def);
  }
  transform(transform) {
    return new ZodEffects({
      ...processCreateParams(this._def),
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "transform", transform }
    });
  }
  default(def) {
    const defaultValueFunc = typeof def === "function" ? def : () => def;
    return new ZodDefault({
      ...processCreateParams(this._def),
      innerType: this,
      defaultValue: defaultValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodDefault
    });
  }
  brand() {
    return new ZodBranded({
      typeName: ZodFirstPartyTypeKind.ZodBranded,
      type: this,
      ...processCreateParams(this._def)
    });
  }
  catch(def) {
    const catchValueFunc = typeof def === "function" ? def : () => def;
    return new ZodCatch({
      ...processCreateParams(this._def),
      innerType: this,
      catchValue: catchValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodCatch
    });
  }
  describe(description) {
    const This = this.constructor;
    return new This({
      ...this._def,
      description
    });
  }
  pipe(target) {
    return ZodPipeline.create(this, target);
  }
  readonly() {
    return ZodReadonly.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
};
var cuidRegex = /^c[^\s-]{8,}$/i;
var cuid2Regex = /^[0-9a-z]+$/;
var ulidRegex = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
var uuidRegex = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i;
var nanoidRegex = /^[a-z0-9_-]{21}$/i;
var jwtRegex = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/;
var durationRegex = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/;
var emailRegex = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i;
var _emojiRegex = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
var emojiRegex;
var ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv4CidrRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/;
var ipv6Regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/;
var ipv6CidrRegex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64Regex = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/;
var base64urlRegex = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/;
var dateRegexSource = `((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))`;
var dateRegex = new RegExp(`^${dateRegexSource}$`);
function timeRegexSource(args) {
  let secondsRegexSource = `[0-5]\\d`;
  if (args.precision) {
    secondsRegexSource = `${secondsRegexSource}\\.\\d{${args.precision}}`;
  } else if (args.precision == null) {
    secondsRegexSource = `${secondsRegexSource}(\\.\\d+)?`;
  }
  const secondsQuantifier = args.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${secondsRegexSource})${secondsQuantifier}`;
}
__name(timeRegexSource, "timeRegexSource");
function timeRegex(args) {
  return new RegExp(`^${timeRegexSource(args)}$`);
}
__name(timeRegex, "timeRegex");
function datetimeRegex(args) {
  let regex = `${dateRegexSource}T${timeRegexSource(args)}`;
  const opts = [];
  opts.push(args.local ? `Z?` : `Z`);
  if (args.offset)
    opts.push(`([+-]\\d{2}:?\\d{2})`);
  regex = `${regex}(${opts.join("|")})`;
  return new RegExp(`^${regex}$`);
}
__name(datetimeRegex, "datetimeRegex");
function isValidIP(ip, version) {
  if ((version === "v4" || !version) && ipv4Regex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6Regex.test(ip)) {
    return true;
  }
  return false;
}
__name(isValidIP, "isValidIP");
function isValidJWT(jwt, alg) {
  if (!jwtRegex.test(jwt))
    return false;
  try {
    const [header2] = jwt.split(".");
    if (!header2)
      return false;
    const base64 = header2.replace(/-/g, "+").replace(/_/g, "/").padEnd(header2.length + (4 - header2.length % 4) % 4, "=");
    const decoded = JSON.parse(atob(base64));
    if (typeof decoded !== "object" || decoded === null)
      return false;
    if ("typ" in decoded && decoded?.typ !== "JWT")
      return false;
    if (!decoded.alg)
      return false;
    if (alg && decoded.alg !== alg)
      return false;
    return true;
  } catch {
    return false;
  }
}
__name(isValidJWT, "isValidJWT");
function isValidCidr(ip, version) {
  if ((version === "v4" || !version) && ipv4CidrRegex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6CidrRegex.test(ip)) {
    return true;
  }
  return false;
}
__name(isValidCidr, "isValidCidr");
var ZodString = class _ZodString extends ZodType {
  static {
    __name(this, "ZodString");
  }
  _parse(input) {
    if (this._def.coerce) {
      input.data = String(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.string) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.string,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const status = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.length < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.length > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "length") {
        const tooBig = input.data.length > check.value;
        const tooSmall = input.data.length < check.value;
        if (tooBig || tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          if (tooBig) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_big,
              maximum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          } else if (tooSmall) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_small,
              minimum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          }
          status.dirty();
        }
      } else if (check.kind === "email") {
        if (!emailRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "email",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "emoji") {
        if (!emojiRegex) {
          emojiRegex = new RegExp(_emojiRegex, "u");
        }
        if (!emojiRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "emoji",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "uuid") {
        if (!uuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "uuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "nanoid") {
        if (!nanoidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "nanoid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cuid") {
        if (!cuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cuid2") {
        if (!cuid2Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid2",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "ulid") {
        if (!ulidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ulid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "url") {
        try {
          new URL(input.data);
        } catch {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "regex") {
        check.regex.lastIndex = 0;
        const testResult = check.regex.test(input.data);
        if (!testResult) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "regex",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "trim") {
        input.data = input.data.trim();
      } else if (check.kind === "includes") {
        if (!input.data.includes(check.value, check.position)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { includes: check.value, position: check.position },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "toLowerCase") {
        input.data = input.data.toLowerCase();
      } else if (check.kind === "toUpperCase") {
        input.data = input.data.toUpperCase();
      } else if (check.kind === "startsWith") {
        if (!input.data.startsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { startsWith: check.value },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "endsWith") {
        if (!input.data.endsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { endsWith: check.value },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "datetime") {
        const regex = datetimeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "datetime",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "date") {
        const regex = dateRegex;
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "date",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "time") {
        const regex = timeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "time",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "duration") {
        if (!durationRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "duration",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "ip") {
        if (!isValidIP(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ip",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "jwt") {
        if (!isValidJWT(input.data, check.alg)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "jwt",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cidr") {
        if (!isValidCidr(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cidr",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "base64") {
        if (!base64Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "base64url") {
        if (!base64urlRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  _regex(regex, validation, message) {
    return this.refinement((data) => regex.test(data), {
      validation,
      code: ZodIssueCode.invalid_string,
      ...errorUtil.errToObj(message)
    });
  }
  _addCheck(check) {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  email(message) {
    return this._addCheck({ kind: "email", ...errorUtil.errToObj(message) });
  }
  url(message) {
    return this._addCheck({ kind: "url", ...errorUtil.errToObj(message) });
  }
  emoji(message) {
    return this._addCheck({ kind: "emoji", ...errorUtil.errToObj(message) });
  }
  uuid(message) {
    return this._addCheck({ kind: "uuid", ...errorUtil.errToObj(message) });
  }
  nanoid(message) {
    return this._addCheck({ kind: "nanoid", ...errorUtil.errToObj(message) });
  }
  cuid(message) {
    return this._addCheck({ kind: "cuid", ...errorUtil.errToObj(message) });
  }
  cuid2(message) {
    return this._addCheck({ kind: "cuid2", ...errorUtil.errToObj(message) });
  }
  ulid(message) {
    return this._addCheck({ kind: "ulid", ...errorUtil.errToObj(message) });
  }
  base64(message) {
    return this._addCheck({ kind: "base64", ...errorUtil.errToObj(message) });
  }
  base64url(message) {
    return this._addCheck({
      kind: "base64url",
      ...errorUtil.errToObj(message)
    });
  }
  jwt(options) {
    return this._addCheck({ kind: "jwt", ...errorUtil.errToObj(options) });
  }
  ip(options) {
    return this._addCheck({ kind: "ip", ...errorUtil.errToObj(options) });
  }
  cidr(options) {
    return this._addCheck({ kind: "cidr", ...errorUtil.errToObj(options) });
  }
  datetime(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "datetime",
        precision: null,
        offset: false,
        local: false,
        message: options
      });
    }
    return this._addCheck({
      kind: "datetime",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      offset: options?.offset ?? false,
      local: options?.local ?? false,
      ...errorUtil.errToObj(options?.message)
    });
  }
  date(message) {
    return this._addCheck({ kind: "date", message });
  }
  time(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "time",
        precision: null,
        message: options
      });
    }
    return this._addCheck({
      kind: "time",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      ...errorUtil.errToObj(options?.message)
    });
  }
  duration(message) {
    return this._addCheck({ kind: "duration", ...errorUtil.errToObj(message) });
  }
  regex(regex, message) {
    return this._addCheck({
      kind: "regex",
      regex,
      ...errorUtil.errToObj(message)
    });
  }
  includes(value, options) {
    return this._addCheck({
      kind: "includes",
      value,
      position: options?.position,
      ...errorUtil.errToObj(options?.message)
    });
  }
  startsWith(value, message) {
    return this._addCheck({
      kind: "startsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  endsWith(value, message) {
    return this._addCheck({
      kind: "endsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  min(minLength, message) {
    return this._addCheck({
      kind: "min",
      value: minLength,
      ...errorUtil.errToObj(message)
    });
  }
  max(maxLength, message) {
    return this._addCheck({
      kind: "max",
      value: maxLength,
      ...errorUtil.errToObj(message)
    });
  }
  length(len, message) {
    return this._addCheck({
      kind: "length",
      value: len,
      ...errorUtil.errToObj(message)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(message) {
    return this.min(1, errorUtil.errToObj(message));
  }
  trim() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toUpperCase" }]
    });
  }
  get isDatetime() {
    return !!this._def.checks.find((ch) => ch.kind === "datetime");
  }
  get isDate() {
    return !!this._def.checks.find((ch) => ch.kind === "date");
  }
  get isTime() {
    return !!this._def.checks.find((ch) => ch.kind === "time");
  }
  get isDuration() {
    return !!this._def.checks.find((ch) => ch.kind === "duration");
  }
  get isEmail() {
    return !!this._def.checks.find((ch) => ch.kind === "email");
  }
  get isURL() {
    return !!this._def.checks.find((ch) => ch.kind === "url");
  }
  get isEmoji() {
    return !!this._def.checks.find((ch) => ch.kind === "emoji");
  }
  get isUUID() {
    return !!this._def.checks.find((ch) => ch.kind === "uuid");
  }
  get isNANOID() {
    return !!this._def.checks.find((ch) => ch.kind === "nanoid");
  }
  get isCUID() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid");
  }
  get isCUID2() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid2");
  }
  get isULID() {
    return !!this._def.checks.find((ch) => ch.kind === "ulid");
  }
  get isIP() {
    return !!this._def.checks.find((ch) => ch.kind === "ip");
  }
  get isCIDR() {
    return !!this._def.checks.find((ch) => ch.kind === "cidr");
  }
  get isBase64() {
    return !!this._def.checks.find((ch) => ch.kind === "base64");
  }
  get isBase64url() {
    return !!this._def.checks.find((ch) => ch.kind === "base64url");
  }
  get minLength() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxLength() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodString.create = (params) => {
  return new ZodString({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodString,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
function floatSafeRemainder(val, step) {
  const valDecCount = (val.toString().split(".")[1] || "").length;
  const stepDecCount = (step.toString().split(".")[1] || "").length;
  const decCount = valDecCount > stepDecCount ? valDecCount : stepDecCount;
  const valInt = Number.parseInt(val.toFixed(decCount).replace(".", ""));
  const stepInt = Number.parseInt(step.toFixed(decCount).replace(".", ""));
  return valInt % stepInt / 10 ** decCount;
}
__name(floatSafeRemainder, "floatSafeRemainder");
var ZodNumber = class _ZodNumber extends ZodType {
  static {
    __name(this, "ZodNumber");
  }
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
    this.step = this.multipleOf;
  }
  _parse(input) {
    if (this._def.coerce) {
      input.data = Number(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.number) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.number,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    let ctx = void 0;
    const status = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "int") {
        if (!util.isInteger(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_type,
            expected: "integer",
            received: "float",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (floatSafeRemainder(input.data, check.value) !== 0) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "finite") {
        if (!Number.isFinite(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_finite,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodNumber({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodNumber({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  int(message) {
    return this._addCheck({
      kind: "int",
      message: errorUtil.toString(message)
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  finite(message) {
    return this._addCheck({
      kind: "finite",
      message: errorUtil.toString(message)
    });
  }
  safe(message) {
    return this._addCheck({
      kind: "min",
      inclusive: true,
      value: Number.MIN_SAFE_INTEGER,
      message: errorUtil.toString(message)
    })._addCheck({
      kind: "max",
      inclusive: true,
      value: Number.MAX_SAFE_INTEGER,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
  get isInt() {
    return !!this._def.checks.find((ch) => ch.kind === "int" || ch.kind === "multipleOf" && util.isInteger(ch.value));
  }
  get isFinite() {
    let max = null;
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "finite" || ch.kind === "int" || ch.kind === "multipleOf") {
        return true;
      } else if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      } else if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return Number.isFinite(min) && Number.isFinite(max);
  }
};
ZodNumber.create = (params) => {
  return new ZodNumber({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodNumber,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodBigInt = class _ZodBigInt extends ZodType {
  static {
    __name(this, "ZodBigInt");
  }
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
  }
  _parse(input) {
    if (this._def.coerce) {
      try {
        input.data = BigInt(input.data);
      } catch {
        return this._getInvalidInput(input);
      }
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.bigint) {
      return this._getInvalidInput(input);
    }
    let ctx = void 0;
    const status = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            type: "bigint",
            minimum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            type: "bigint",
            maximum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (input.data % check.value !== BigInt(0)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  _getInvalidInput(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.bigint,
      received: ctx.parsedType
    });
    return INVALID;
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodBigInt({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodBigInt({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodBigInt.create = (params) => {
  return new ZodBigInt({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodBigInt,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
var ZodBoolean = class extends ZodType {
  static {
    __name(this, "ZodBoolean");
  }
  _parse(input) {
    if (this._def.coerce) {
      input.data = Boolean(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.boolean) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.boolean,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodBoolean.create = (params) => {
  return new ZodBoolean({
    typeName: ZodFirstPartyTypeKind.ZodBoolean,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodDate = class _ZodDate extends ZodType {
  static {
    __name(this, "ZodDate");
  }
  _parse(input) {
    if (this._def.coerce) {
      input.data = new Date(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.date) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.date,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    if (Number.isNaN(input.data.getTime())) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_date
      });
      return INVALID;
    }
    const status = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.getTime() < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            message: check.message,
            inclusive: true,
            exact: false,
            minimum: check.value,
            type: "date"
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.getTime() > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            message: check.message,
            inclusive: true,
            exact: false,
            maximum: check.value,
            type: "date"
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return {
      status: status.value,
      value: new Date(input.data.getTime())
    };
  }
  _addCheck(check) {
    return new _ZodDate({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  min(minDate, message) {
    return this._addCheck({
      kind: "min",
      value: minDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  max(maxDate, message) {
    return this._addCheck({
      kind: "max",
      value: maxDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  get minDate() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min != null ? new Date(min) : null;
  }
  get maxDate() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max != null ? new Date(max) : null;
  }
};
ZodDate.create = (params) => {
  return new ZodDate({
    checks: [],
    coerce: params?.coerce || false,
    typeName: ZodFirstPartyTypeKind.ZodDate,
    ...processCreateParams(params)
  });
};
var ZodSymbol = class extends ZodType {
  static {
    __name(this, "ZodSymbol");
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.symbol) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.symbol,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodSymbol.create = (params) => {
  return new ZodSymbol({
    typeName: ZodFirstPartyTypeKind.ZodSymbol,
    ...processCreateParams(params)
  });
};
var ZodUndefined = class extends ZodType {
  static {
    __name(this, "ZodUndefined");
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.undefined,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodUndefined.create = (params) => {
  return new ZodUndefined({
    typeName: ZodFirstPartyTypeKind.ZodUndefined,
    ...processCreateParams(params)
  });
};
var ZodNull = class extends ZodType {
  static {
    __name(this, "ZodNull");
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.null) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.null,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodNull.create = (params) => {
  return new ZodNull({
    typeName: ZodFirstPartyTypeKind.ZodNull,
    ...processCreateParams(params)
  });
};
var ZodAny = class extends ZodType {
  static {
    __name(this, "ZodAny");
  }
  constructor() {
    super(...arguments);
    this._any = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodAny.create = (params) => {
  return new ZodAny({
    typeName: ZodFirstPartyTypeKind.ZodAny,
    ...processCreateParams(params)
  });
};
var ZodUnknown = class extends ZodType {
  static {
    __name(this, "ZodUnknown");
  }
  constructor() {
    super(...arguments);
    this._unknown = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodUnknown.create = (params) => {
  return new ZodUnknown({
    typeName: ZodFirstPartyTypeKind.ZodUnknown,
    ...processCreateParams(params)
  });
};
var ZodNever = class extends ZodType {
  static {
    __name(this, "ZodNever");
  }
  _parse(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.never,
      received: ctx.parsedType
    });
    return INVALID;
  }
};
ZodNever.create = (params) => {
  return new ZodNever({
    typeName: ZodFirstPartyTypeKind.ZodNever,
    ...processCreateParams(params)
  });
};
var ZodVoid = class extends ZodType {
  static {
    __name(this, "ZodVoid");
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.void,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodVoid.create = (params) => {
  return new ZodVoid({
    typeName: ZodFirstPartyTypeKind.ZodVoid,
    ...processCreateParams(params)
  });
};
var ZodArray = class _ZodArray extends ZodType {
  static {
    __name(this, "ZodArray");
  }
  _parse(input) {
    const { ctx, status } = this._processInputParams(input);
    const def = this._def;
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (def.exactLength !== null) {
      const tooBig = ctx.data.length > def.exactLength.value;
      const tooSmall = ctx.data.length < def.exactLength.value;
      if (tooBig || tooSmall) {
        addIssueToContext(ctx, {
          code: tooBig ? ZodIssueCode.too_big : ZodIssueCode.too_small,
          minimum: tooSmall ? def.exactLength.value : void 0,
          maximum: tooBig ? def.exactLength.value : void 0,
          type: "array",
          inclusive: true,
          exact: true,
          message: def.exactLength.message
        });
        status.dirty();
      }
    }
    if (def.minLength !== null) {
      if (ctx.data.length < def.minLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.minLength.message
        });
        status.dirty();
      }
    }
    if (def.maxLength !== null) {
      if (ctx.data.length > def.maxLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.maxLength.message
        });
        status.dirty();
      }
    }
    if (ctx.common.async) {
      return Promise.all([...ctx.data].map((item, i) => {
        return def.type._parseAsync(new ParseInputLazyPath(ctx, item, ctx.path, i));
      })).then((result2) => {
        return ParseStatus.mergeArray(status, result2);
      });
    }
    const result = [...ctx.data].map((item, i) => {
      return def.type._parseSync(new ParseInputLazyPath(ctx, item, ctx.path, i));
    });
    return ParseStatus.mergeArray(status, result);
  }
  get element() {
    return this._def.type;
  }
  min(minLength, message) {
    return new _ZodArray({
      ...this._def,
      minLength: { value: minLength, message: errorUtil.toString(message) }
    });
  }
  max(maxLength, message) {
    return new _ZodArray({
      ...this._def,
      maxLength: { value: maxLength, message: errorUtil.toString(message) }
    });
  }
  length(len, message) {
    return new _ZodArray({
      ...this._def,
      exactLength: { value: len, message: errorUtil.toString(message) }
    });
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodArray.create = (schema, params) => {
  return new ZodArray({
    type: schema,
    minLength: null,
    maxLength: null,
    exactLength: null,
    typeName: ZodFirstPartyTypeKind.ZodArray,
    ...processCreateParams(params)
  });
};
function deepPartialify(schema) {
  if (schema instanceof ZodObject) {
    const newShape = {};
    for (const key in schema.shape) {
      const fieldSchema = schema.shape[key];
      newShape[key] = ZodOptional.create(deepPartialify(fieldSchema));
    }
    return new ZodObject({
      ...schema._def,
      shape: /* @__PURE__ */ __name(() => newShape, "shape")
    });
  } else if (schema instanceof ZodArray) {
    return new ZodArray({
      ...schema._def,
      type: deepPartialify(schema.element)
    });
  } else if (schema instanceof ZodOptional) {
    return ZodOptional.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodNullable) {
    return ZodNullable.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodTuple) {
    return ZodTuple.create(schema.items.map((item) => deepPartialify(item)));
  } else {
    return schema;
  }
}
__name(deepPartialify, "deepPartialify");
var ZodObject = class _ZodObject extends ZodType {
  static {
    __name(this, "ZodObject");
  }
  constructor() {
    super(...arguments);
    this._cached = null;
    this.nonstrict = this.passthrough;
    this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const shape = this._def.shape();
    const keys = util.objectKeys(shape);
    this._cached = { shape, keys };
    return this._cached;
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.object) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const { status, ctx } = this._processInputParams(input);
    const { shape, keys: shapeKeys } = this._getCached();
    const extraKeys = [];
    if (!(this._def.catchall instanceof ZodNever && this._def.unknownKeys === "strip")) {
      for (const key in ctx.data) {
        if (!shapeKeys.includes(key)) {
          extraKeys.push(key);
        }
      }
    }
    const pairs = [];
    for (const key of shapeKeys) {
      const keyValidator = shape[key];
      const value = ctx.data[key];
      pairs.push({
        key: { status: "valid", value: key },
        value: keyValidator._parse(new ParseInputLazyPath(ctx, value, ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (this._def.catchall instanceof ZodNever) {
      const unknownKeys = this._def.unknownKeys;
      if (unknownKeys === "passthrough") {
        for (const key of extraKeys) {
          pairs.push({
            key: { status: "valid", value: key },
            value: { status: "valid", value: ctx.data[key] }
          });
        }
      } else if (unknownKeys === "strict") {
        if (extraKeys.length > 0) {
          addIssueToContext(ctx, {
            code: ZodIssueCode.unrecognized_keys,
            keys: extraKeys
          });
          status.dirty();
        }
      } else if (unknownKeys === "strip") {
      } else {
        throw new Error(`Internal ZodObject error: invalid unknownKeys value.`);
      }
    } else {
      const catchall = this._def.catchall;
      for (const key of extraKeys) {
        const value = ctx.data[key];
        pairs.push({
          key: { status: "valid", value: key },
          value: catchall._parse(
            new ParseInputLazyPath(ctx, value, ctx.path, key)
            //, ctx.child(key), value, getParsedType(value)
          ),
          alwaysSet: key in ctx.data
        });
      }
    }
    if (ctx.common.async) {
      return Promise.resolve().then(async () => {
        const syncPairs = [];
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          syncPairs.push({
            key,
            value,
            alwaysSet: pair.alwaysSet
          });
        }
        return syncPairs;
      }).then((syncPairs) => {
        return ParseStatus.mergeObjectSync(status, syncPairs);
      });
    } else {
      return ParseStatus.mergeObjectSync(status, pairs);
    }
  }
  get shape() {
    return this._def.shape();
  }
  strict(message) {
    errorUtil.errToObj;
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strict",
      ...message !== void 0 ? {
        errorMap: /* @__PURE__ */ __name((issue, ctx) => {
          const defaultError = this._def.errorMap?.(issue, ctx).message ?? ctx.defaultError;
          if (issue.code === "unrecognized_keys")
            return {
              message: errorUtil.errToObj(message).message ?? defaultError
            };
          return {
            message: defaultError
          };
        }, "errorMap")
      } : {}
    });
  }
  strip() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "passthrough"
    });
  }
  // const AugmentFactory =
  //   <Def extends ZodObjectDef>(def: Def) =>
  //   <Augmentation extends ZodRawShape>(
  //     augmentation: Augmentation
  //   ): ZodObject<
  //     extendShape<ReturnType<Def["shape"]>, Augmentation>,
  //     Def["unknownKeys"],
  //     Def["catchall"]
  //   > => {
  //     return new ZodObject({
  //       ...def,
  //       shape: () => ({
  //         ...def.shape(),
  //         ...augmentation,
  //       }),
  //     }) as any;
  //   };
  extend(augmentation) {
    return new _ZodObject({
      ...this._def,
      shape: /* @__PURE__ */ __name(() => ({
        ...this._def.shape(),
        ...augmentation
      }), "shape")
    });
  }
  /**
   * Prior to zod@1.0.12 there was a bug in the
   * inferred type of merged objects. Please
   * upgrade if you are experiencing issues.
   */
  merge(merging) {
    const merged = new _ZodObject({
      unknownKeys: merging._def.unknownKeys,
      catchall: merging._def.catchall,
      shape: /* @__PURE__ */ __name(() => ({
        ...this._def.shape(),
        ...merging._def.shape()
      }), "shape"),
      typeName: ZodFirstPartyTypeKind.ZodObject
    });
    return merged;
  }
  // merge<
  //   Incoming extends AnyZodObject,
  //   Augmentation extends Incoming["shape"],
  //   NewOutput extends {
  //     [k in keyof Augmentation | keyof Output]: k extends keyof Augmentation
  //       ? Augmentation[k]["_output"]
  //       : k extends keyof Output
  //       ? Output[k]
  //       : never;
  //   },
  //   NewInput extends {
  //     [k in keyof Augmentation | keyof Input]: k extends keyof Augmentation
  //       ? Augmentation[k]["_input"]
  //       : k extends keyof Input
  //       ? Input[k]
  //       : never;
  //   }
  // >(
  //   merging: Incoming
  // ): ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"],
  //   NewOutput,
  //   NewInput
  // > {
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  setKey(key, schema) {
    return this.augment({ [key]: schema });
  }
  // merge<Incoming extends AnyZodObject>(
  //   merging: Incoming
  // ): //ZodObject<T & Incoming["_shape"], UnknownKeys, Catchall> = (merging) => {
  // ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"]
  // > {
  //   // const mergedShape = objectUtil.mergeShapes(
  //   //   this._def.shape(),
  //   //   merging._def.shape()
  //   // );
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  catchall(index) {
    return new _ZodObject({
      ...this._def,
      catchall: index
    });
  }
  pick(mask) {
    const shape = {};
    for (const key of util.objectKeys(mask)) {
      if (mask[key] && this.shape[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: /* @__PURE__ */ __name(() => shape, "shape")
    });
  }
  omit(mask) {
    const shape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (!mask[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: /* @__PURE__ */ __name(() => shape, "shape")
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return deepPartialify(this);
  }
  partial(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      const fieldSchema = this.shape[key];
      if (mask && !mask[key]) {
        newShape[key] = fieldSchema;
      } else {
        newShape[key] = fieldSchema.optional();
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: /* @__PURE__ */ __name(() => newShape, "shape")
    });
  }
  required(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (mask && !mask[key]) {
        newShape[key] = this.shape[key];
      } else {
        const fieldSchema = this.shape[key];
        let newField = fieldSchema;
        while (newField instanceof ZodOptional) {
          newField = newField._def.innerType;
        }
        newShape[key] = newField;
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: /* @__PURE__ */ __name(() => newShape, "shape")
    });
  }
  keyof() {
    return createZodEnum(util.objectKeys(this.shape));
  }
};
ZodObject.create = (shape, params) => {
  return new ZodObject({
    shape: /* @__PURE__ */ __name(() => shape, "shape"),
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.strictCreate = (shape, params) => {
  return new ZodObject({
    shape: /* @__PURE__ */ __name(() => shape, "shape"),
    unknownKeys: "strict",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.lazycreate = (shape, params) => {
  return new ZodObject({
    shape,
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
var ZodUnion = class extends ZodType {
  static {
    __name(this, "ZodUnion");
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const options = this._def.options;
    function handleResults(results) {
      for (const result of results) {
        if (result.result.status === "valid") {
          return result.result;
        }
      }
      for (const result of results) {
        if (result.result.status === "dirty") {
          ctx.common.issues.push(...result.ctx.common.issues);
          return result.result;
        }
      }
      const unionErrors = results.map((result) => new ZodError(result.ctx.common.issues));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
    __name(handleResults, "handleResults");
    if (ctx.common.async) {
      return Promise.all(options.map(async (option) => {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        return {
          result: await option._parseAsync({
            data: ctx.data,
            path: ctx.path,
            parent: childCtx
          }),
          ctx: childCtx
        };
      })).then(handleResults);
    } else {
      let dirty = void 0;
      const issues = [];
      for (const option of options) {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        const result = option._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: childCtx
        });
        if (result.status === "valid") {
          return result;
        } else if (result.status === "dirty" && !dirty) {
          dirty = { result, ctx: childCtx };
        }
        if (childCtx.common.issues.length) {
          issues.push(childCtx.common.issues);
        }
      }
      if (dirty) {
        ctx.common.issues.push(...dirty.ctx.common.issues);
        return dirty.result;
      }
      const unionErrors = issues.map((issues2) => new ZodError(issues2));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
  }
  get options() {
    return this._def.options;
  }
};
ZodUnion.create = (types, params) => {
  return new ZodUnion({
    options: types,
    typeName: ZodFirstPartyTypeKind.ZodUnion,
    ...processCreateParams(params)
  });
};
var getDiscriminator = /* @__PURE__ */ __name((type) => {
  if (type instanceof ZodLazy) {
    return getDiscriminator(type.schema);
  } else if (type instanceof ZodEffects) {
    return getDiscriminator(type.innerType());
  } else if (type instanceof ZodLiteral) {
    return [type.value];
  } else if (type instanceof ZodEnum) {
    return type.options;
  } else if (type instanceof ZodNativeEnum) {
    return util.objectValues(type.enum);
  } else if (type instanceof ZodDefault) {
    return getDiscriminator(type._def.innerType);
  } else if (type instanceof ZodUndefined) {
    return [void 0];
  } else if (type instanceof ZodNull) {
    return [null];
  } else if (type instanceof ZodOptional) {
    return [void 0, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodNullable) {
    return [null, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodBranded) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodReadonly) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodCatch) {
    return getDiscriminator(type._def.innerType);
  } else {
    return [];
  }
}, "getDiscriminator");
var ZodDiscriminatedUnion = class _ZodDiscriminatedUnion extends ZodType {
  static {
    __name(this, "ZodDiscriminatedUnion");
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const discriminator = this.discriminator;
    const discriminatorValue = ctx.data[discriminator];
    const option = this.optionsMap.get(discriminatorValue);
    if (!option) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union_discriminator,
        options: Array.from(this.optionsMap.keys()),
        path: [discriminator]
      });
      return INVALID;
    }
    if (ctx.common.async) {
      return option._parseAsync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    } else {
      return option._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    }
  }
  get discriminator() {
    return this._def.discriminator;
  }
  get options() {
    return this._def.options;
  }
  get optionsMap() {
    return this._def.optionsMap;
  }
  /**
   * The constructor of the discriminated union schema. Its behaviour is very similar to that of the normal z.union() constructor.
   * However, it only allows a union of objects, all of which need to share a discriminator property. This property must
   * have a different value for each object in the union.
   * @param discriminator the name of the discriminator property
   * @param types an array of object schemas
   * @param params
   */
  static create(discriminator, options, params) {
    const optionsMap = /* @__PURE__ */ new Map();
    for (const type of options) {
      const discriminatorValues = getDiscriminator(type.shape[discriminator]);
      if (!discriminatorValues.length) {
        throw new Error(`A discriminator value for key \`${discriminator}\` could not be extracted from all schema options`);
      }
      for (const value of discriminatorValues) {
        if (optionsMap.has(value)) {
          throw new Error(`Discriminator property ${String(discriminator)} has duplicate value ${String(value)}`);
        }
        optionsMap.set(value, type);
      }
    }
    return new _ZodDiscriminatedUnion({
      typeName: ZodFirstPartyTypeKind.ZodDiscriminatedUnion,
      discriminator,
      options,
      optionsMap,
      ...processCreateParams(params)
    });
  }
};
function mergeValues(a, b) {
  const aType = getParsedType(a);
  const bType = getParsedType(b);
  if (a === b) {
    return { valid: true, data: a };
  } else if (aType === ZodParsedType.object && bType === ZodParsedType.object) {
    const bKeys = util.objectKeys(b);
    const sharedKeys = util.objectKeys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  } else if (aType === ZodParsedType.array && bType === ZodParsedType.array) {
    if (a.length !== b.length) {
      return { valid: false };
    }
    const newArray = [];
    for (let index = 0; index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  } else if (aType === ZodParsedType.date && bType === ZodParsedType.date && +a === +b) {
    return { valid: true, data: a };
  } else {
    return { valid: false };
  }
}
__name(mergeValues, "mergeValues");
var ZodIntersection = class extends ZodType {
  static {
    __name(this, "ZodIntersection");
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    const handleParsed = /* @__PURE__ */ __name((parsedLeft, parsedRight) => {
      if (isAborted(parsedLeft) || isAborted(parsedRight)) {
        return INVALID;
      }
      const merged = mergeValues(parsedLeft.value, parsedRight.value);
      if (!merged.valid) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.invalid_intersection_types
        });
        return INVALID;
      }
      if (isDirty(parsedLeft) || isDirty(parsedRight)) {
        status.dirty();
      }
      return { status: status.value, value: merged.data };
    }, "handleParsed");
    if (ctx.common.async) {
      return Promise.all([
        this._def.left._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        }),
        this._def.right._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        })
      ]).then(([left, right]) => handleParsed(left, right));
    } else {
      return handleParsed(this._def.left._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }), this._def.right._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }));
    }
  }
};
ZodIntersection.create = (left, right, params) => {
  return new ZodIntersection({
    left,
    right,
    typeName: ZodFirstPartyTypeKind.ZodIntersection,
    ...processCreateParams(params)
  });
};
var ZodTuple = class _ZodTuple extends ZodType {
  static {
    __name(this, "ZodTuple");
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (ctx.data.length < this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_small,
        minimum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      return INVALID;
    }
    const rest = this._def.rest;
    if (!rest && ctx.data.length > this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_big,
        maximum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      status.dirty();
    }
    const items = [...ctx.data].map((item, itemIndex) => {
      const schema = this._def.items[itemIndex] || this._def.rest;
      if (!schema)
        return null;
      return schema._parse(new ParseInputLazyPath(ctx, item, ctx.path, itemIndex));
    }).filter((x) => !!x);
    if (ctx.common.async) {
      return Promise.all(items).then((results) => {
        return ParseStatus.mergeArray(status, results);
      });
    } else {
      return ParseStatus.mergeArray(status, items);
    }
  }
  get items() {
    return this._def.items;
  }
  rest(rest) {
    return new _ZodTuple({
      ...this._def,
      rest
    });
  }
};
ZodTuple.create = (schemas, params) => {
  if (!Array.isArray(schemas)) {
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  }
  return new ZodTuple({
    items: schemas,
    typeName: ZodFirstPartyTypeKind.ZodTuple,
    rest: null,
    ...processCreateParams(params)
  });
};
var ZodRecord = class _ZodRecord extends ZodType {
  static {
    __name(this, "ZodRecord");
  }
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const pairs = [];
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    for (const key in ctx.data) {
      pairs.push({
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, key)),
        value: valueType._parse(new ParseInputLazyPath(ctx, ctx.data[key], ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (ctx.common.async) {
      return ParseStatus.mergeObjectAsync(status, pairs);
    } else {
      return ParseStatus.mergeObjectSync(status, pairs);
    }
  }
  get element() {
    return this._def.valueType;
  }
  static create(first, second, third) {
    if (second instanceof ZodType) {
      return new _ZodRecord({
        keyType: first,
        valueType: second,
        typeName: ZodFirstPartyTypeKind.ZodRecord,
        ...processCreateParams(third)
      });
    }
    return new _ZodRecord({
      keyType: ZodString.create(),
      valueType: first,
      typeName: ZodFirstPartyTypeKind.ZodRecord,
      ...processCreateParams(second)
    });
  }
};
var ZodMap = class extends ZodType {
  static {
    __name(this, "ZodMap");
  }
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.map) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.map,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    const pairs = [...ctx.data.entries()].map(([key, value], index) => {
      return {
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, [index, "key"])),
        value: valueType._parse(new ParseInputLazyPath(ctx, value, ctx.path, [index, "value"]))
      };
    });
    if (ctx.common.async) {
      const finalMap = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          if (key.status === "aborted" || value.status === "aborted") {
            return INVALID;
          }
          if (key.status === "dirty" || value.status === "dirty") {
            status.dirty();
          }
          finalMap.set(key.value, value.value);
        }
        return { status: status.value, value: finalMap };
      });
    } else {
      const finalMap = /* @__PURE__ */ new Map();
      for (const pair of pairs) {
        const key = pair.key;
        const value = pair.value;
        if (key.status === "aborted" || value.status === "aborted") {
          return INVALID;
        }
        if (key.status === "dirty" || value.status === "dirty") {
          status.dirty();
        }
        finalMap.set(key.value, value.value);
      }
      return { status: status.value, value: finalMap };
    }
  }
};
ZodMap.create = (keyType, valueType, params) => {
  return new ZodMap({
    valueType,
    keyType,
    typeName: ZodFirstPartyTypeKind.ZodMap,
    ...processCreateParams(params)
  });
};
var ZodSet = class _ZodSet extends ZodType {
  static {
    __name(this, "ZodSet");
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.set) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.set,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const def = this._def;
    if (def.minSize !== null) {
      if (ctx.data.size < def.minSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.minSize.message
        });
        status.dirty();
      }
    }
    if (def.maxSize !== null) {
      if (ctx.data.size > def.maxSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.maxSize.message
        });
        status.dirty();
      }
    }
    const valueType = this._def.valueType;
    function finalizeSet(elements2) {
      const parsedSet = /* @__PURE__ */ new Set();
      for (const element of elements2) {
        if (element.status === "aborted")
          return INVALID;
        if (element.status === "dirty")
          status.dirty();
        parsedSet.add(element.value);
      }
      return { status: status.value, value: parsedSet };
    }
    __name(finalizeSet, "finalizeSet");
    const elements = [...ctx.data.values()].map((item, i) => valueType._parse(new ParseInputLazyPath(ctx, item, ctx.path, i)));
    if (ctx.common.async) {
      return Promise.all(elements).then((elements2) => finalizeSet(elements2));
    } else {
      return finalizeSet(elements);
    }
  }
  min(minSize, message) {
    return new _ZodSet({
      ...this._def,
      minSize: { value: minSize, message: errorUtil.toString(message) }
    });
  }
  max(maxSize, message) {
    return new _ZodSet({
      ...this._def,
      maxSize: { value: maxSize, message: errorUtil.toString(message) }
    });
  }
  size(size, message) {
    return this.min(size, message).max(size, message);
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodSet.create = (valueType, params) => {
  return new ZodSet({
    valueType,
    minSize: null,
    maxSize: null,
    typeName: ZodFirstPartyTypeKind.ZodSet,
    ...processCreateParams(params)
  });
};
var ZodFunction = class _ZodFunction extends ZodType {
  static {
    __name(this, "ZodFunction");
  }
  constructor() {
    super(...arguments);
    this.validate = this.implement;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.function) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.function,
        received: ctx.parsedType
      });
      return INVALID;
    }
    function makeArgsIssue(args, error) {
      return makeIssue({
        data: args,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_arguments,
          argumentsError: error
        }
      });
    }
    __name(makeArgsIssue, "makeArgsIssue");
    function makeReturnsIssue(returns, error) {
      return makeIssue({
        data: returns,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_return_type,
          returnTypeError: error
        }
      });
    }
    __name(makeReturnsIssue, "makeReturnsIssue");
    const params = { errorMap: ctx.common.contextualErrorMap };
    const fn = ctx.data;
    if (this._def.returns instanceof ZodPromise) {
      const me = this;
      return OK(async function(...args) {
        const error = new ZodError([]);
        const parsedArgs = await me._def.args.parseAsync(args, params).catch((e) => {
          error.addIssue(makeArgsIssue(args, e));
          throw error;
        });
        const result = await Reflect.apply(fn, this, parsedArgs);
        const parsedReturns = await me._def.returns._def.type.parseAsync(result, params).catch((e) => {
          error.addIssue(makeReturnsIssue(result, e));
          throw error;
        });
        return parsedReturns;
      });
    } else {
      const me = this;
      return OK(function(...args) {
        const parsedArgs = me._def.args.safeParse(args, params);
        if (!parsedArgs.success) {
          throw new ZodError([makeArgsIssue(args, parsedArgs.error)]);
        }
        const result = Reflect.apply(fn, this, parsedArgs.data);
        const parsedReturns = me._def.returns.safeParse(result, params);
        if (!parsedReturns.success) {
          throw new ZodError([makeReturnsIssue(result, parsedReturns.error)]);
        }
        return parsedReturns.data;
      });
    }
  }
  parameters() {
    return this._def.args;
  }
  returnType() {
    return this._def.returns;
  }
  args(...items) {
    return new _ZodFunction({
      ...this._def,
      args: ZodTuple.create(items).rest(ZodUnknown.create())
    });
  }
  returns(returnType) {
    return new _ZodFunction({
      ...this._def,
      returns: returnType
    });
  }
  implement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  strictImplement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  static create(args, returns, params) {
    return new _ZodFunction({
      args: args ? args : ZodTuple.create([]).rest(ZodUnknown.create()),
      returns: returns || ZodUnknown.create(),
      typeName: ZodFirstPartyTypeKind.ZodFunction,
      ...processCreateParams(params)
    });
  }
};
var ZodLazy = class extends ZodType {
  static {
    __name(this, "ZodLazy");
  }
  get schema() {
    return this._def.getter();
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const lazySchema = this._def.getter();
    return lazySchema._parse({ data: ctx.data, path: ctx.path, parent: ctx });
  }
};
ZodLazy.create = (getter, params) => {
  return new ZodLazy({
    getter,
    typeName: ZodFirstPartyTypeKind.ZodLazy,
    ...processCreateParams(params)
  });
};
var ZodLiteral = class extends ZodType {
  static {
    __name(this, "ZodLiteral");
  }
  _parse(input) {
    if (input.data !== this._def.value) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_literal,
        expected: this._def.value
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
  get value() {
    return this._def.value;
  }
};
ZodLiteral.create = (value, params) => {
  return new ZodLiteral({
    value,
    typeName: ZodFirstPartyTypeKind.ZodLiteral,
    ...processCreateParams(params)
  });
};
function createZodEnum(values, params) {
  return new ZodEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodEnum,
    ...processCreateParams(params)
  });
}
__name(createZodEnum, "createZodEnum");
var ZodEnum = class _ZodEnum extends ZodType {
  static {
    __name(this, "ZodEnum");
  }
  _parse(input) {
    if (typeof input.data !== "string") {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(this._def.values);
    }
    if (!this._cache.has(input.data)) {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get options() {
    return this._def.values;
  }
  get enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Values() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  extract(values, newDef = this._def) {
    return _ZodEnum.create(values, {
      ...this._def,
      ...newDef
    });
  }
  exclude(values, newDef = this._def) {
    return _ZodEnum.create(this.options.filter((opt) => !values.includes(opt)), {
      ...this._def,
      ...newDef
    });
  }
};
ZodEnum.create = createZodEnum;
var ZodNativeEnum = class extends ZodType {
  static {
    __name(this, "ZodNativeEnum");
  }
  _parse(input) {
    const nativeEnumValues = util.getValidEnumValues(this._def.values);
    const ctx = this._getOrReturnCtx(input);
    if (ctx.parsedType !== ZodParsedType.string && ctx.parsedType !== ZodParsedType.number) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(util.getValidEnumValues(this._def.values));
    }
    if (!this._cache.has(input.data)) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get enum() {
    return this._def.values;
  }
};
ZodNativeEnum.create = (values, params) => {
  return new ZodNativeEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodNativeEnum,
    ...processCreateParams(params)
  });
};
var ZodPromise = class extends ZodType {
  static {
    __name(this, "ZodPromise");
  }
  unwrap() {
    return this._def.type;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.promise && ctx.common.async === false) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.promise,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const promisified = ctx.parsedType === ZodParsedType.promise ? ctx.data : Promise.resolve(ctx.data);
    return OK(promisified.then((data) => {
      return this._def.type.parseAsync(data, {
        path: ctx.path,
        errorMap: ctx.common.contextualErrorMap
      });
    }));
  }
};
ZodPromise.create = (schema, params) => {
  return new ZodPromise({
    type: schema,
    typeName: ZodFirstPartyTypeKind.ZodPromise,
    ...processCreateParams(params)
  });
};
var ZodEffects = class extends ZodType {
  static {
    __name(this, "ZodEffects");
  }
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === ZodFirstPartyTypeKind.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    const effect = this._def.effect || null;
    const checkCtx = {
      addIssue: /* @__PURE__ */ __name((arg) => {
        addIssueToContext(ctx, arg);
        if (arg.fatal) {
          status.abort();
        } else {
          status.dirty();
        }
      }, "addIssue"),
      get path() {
        return ctx.path;
      }
    };
    checkCtx.addIssue = checkCtx.addIssue.bind(checkCtx);
    if (effect.type === "preprocess") {
      const processed = effect.transform(ctx.data, checkCtx);
      if (ctx.common.async) {
        return Promise.resolve(processed).then(async (processed2) => {
          if (status.value === "aborted")
            return INVALID;
          const result = await this._def.schema._parseAsync({
            data: processed2,
            path: ctx.path,
            parent: ctx
          });
          if (result.status === "aborted")
            return INVALID;
          if (result.status === "dirty")
            return DIRTY(result.value);
          if (status.value === "dirty")
            return DIRTY(result.value);
          return result;
        });
      } else {
        if (status.value === "aborted")
          return INVALID;
        const result = this._def.schema._parseSync({
          data: processed,
          path: ctx.path,
          parent: ctx
        });
        if (result.status === "aborted")
          return INVALID;
        if (result.status === "dirty")
          return DIRTY(result.value);
        if (status.value === "dirty")
          return DIRTY(result.value);
        return result;
      }
    }
    if (effect.type === "refinement") {
      const executeRefinement = /* @__PURE__ */ __name((acc) => {
        const result = effect.refinement(acc, checkCtx);
        if (ctx.common.async) {
          return Promise.resolve(result);
        }
        if (result instanceof Promise) {
          throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");
        }
        return acc;
      }, "executeRefinement");
      if (ctx.common.async === false) {
        const inner = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inner.status === "aborted")
          return INVALID;
        if (inner.status === "dirty")
          status.dirty();
        executeRefinement(inner.value);
        return { status: status.value, value: inner.value };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((inner) => {
          if (inner.status === "aborted")
            return INVALID;
          if (inner.status === "dirty")
            status.dirty();
          return executeRefinement(inner.value).then(() => {
            return { status: status.value, value: inner.value };
          });
        });
      }
    }
    if (effect.type === "transform") {
      if (ctx.common.async === false) {
        const base = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (!isValid(base))
          return INVALID;
        const result = effect.transform(base.value, checkCtx);
        if (result instanceof Promise) {
          throw new Error(`Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.`);
        }
        return { status: status.value, value: result };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((base) => {
          if (!isValid(base))
            return INVALID;
          return Promise.resolve(effect.transform(base.value, checkCtx)).then((result) => ({
            status: status.value,
            value: result
          }));
        });
      }
    }
    util.assertNever(effect);
  }
};
ZodEffects.create = (schema, effect, params) => {
  return new ZodEffects({
    schema,
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    effect,
    ...processCreateParams(params)
  });
};
ZodEffects.createWithPreprocess = (preprocess, schema, params) => {
  return new ZodEffects({
    schema,
    effect: { type: "preprocess", transform: preprocess },
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    ...processCreateParams(params)
  });
};
var ZodOptional = class extends ZodType {
  static {
    __name(this, "ZodOptional");
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.undefined) {
      return OK(void 0);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodOptional.create = (type, params) => {
  return new ZodOptional({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodOptional,
    ...processCreateParams(params)
  });
};
var ZodNullable = class extends ZodType {
  static {
    __name(this, "ZodNullable");
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.null) {
      return OK(null);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodNullable.create = (type, params) => {
  return new ZodNullable({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodNullable,
    ...processCreateParams(params)
  });
};
var ZodDefault = class extends ZodType {
  static {
    __name(this, "ZodDefault");
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    let data = ctx.data;
    if (ctx.parsedType === ZodParsedType.undefined) {
      data = this._def.defaultValue();
    }
    return this._def.innerType._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
};
ZodDefault.create = (type, params) => {
  return new ZodDefault({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodDefault,
    defaultValue: typeof params.default === "function" ? params.default : () => params.default,
    ...processCreateParams(params)
  });
};
var ZodCatch = class extends ZodType {
  static {
    __name(this, "ZodCatch");
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const newCtx = {
      ...ctx,
      common: {
        ...ctx.common,
        issues: []
      }
    };
    const result = this._def.innerType._parse({
      data: newCtx.data,
      path: newCtx.path,
      parent: {
        ...newCtx
      }
    });
    if (isAsync(result)) {
      return result.then((result2) => {
        return {
          status: "valid",
          value: result2.status === "valid" ? result2.value : this._def.catchValue({
            get error() {
              return new ZodError(newCtx.common.issues);
            },
            input: newCtx.data
          })
        };
      });
    } else {
      return {
        status: "valid",
        value: result.status === "valid" ? result.value : this._def.catchValue({
          get error() {
            return new ZodError(newCtx.common.issues);
          },
          input: newCtx.data
        })
      };
    }
  }
  removeCatch() {
    return this._def.innerType;
  }
};
ZodCatch.create = (type, params) => {
  return new ZodCatch({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodCatch,
    catchValue: typeof params.catch === "function" ? params.catch : () => params.catch,
    ...processCreateParams(params)
  });
};
var ZodNaN = class extends ZodType {
  static {
    __name(this, "ZodNaN");
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.nan) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.nan,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
};
ZodNaN.create = (params) => {
  return new ZodNaN({
    typeName: ZodFirstPartyTypeKind.ZodNaN,
    ...processCreateParams(params)
  });
};
var BRAND = /* @__PURE__ */ Symbol("zod_brand");
var ZodBranded = class extends ZodType {
  static {
    __name(this, "ZodBranded");
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const data = ctx.data;
    return this._def.type._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  unwrap() {
    return this._def.type;
  }
};
var ZodPipeline = class _ZodPipeline extends ZodType {
  static {
    __name(this, "ZodPipeline");
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.common.async) {
      const handleAsync = /* @__PURE__ */ __name(async () => {
        const inResult = await this._def.in._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inResult.status === "aborted")
          return INVALID;
        if (inResult.status === "dirty") {
          status.dirty();
          return DIRTY(inResult.value);
        } else {
          return this._def.out._parseAsync({
            data: inResult.value,
            path: ctx.path,
            parent: ctx
          });
        }
      }, "handleAsync");
      return handleAsync();
    } else {
      const inResult = this._def.in._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
      if (inResult.status === "aborted")
        return INVALID;
      if (inResult.status === "dirty") {
        status.dirty();
        return {
          status: "dirty",
          value: inResult.value
        };
      } else {
        return this._def.out._parseSync({
          data: inResult.value,
          path: ctx.path,
          parent: ctx
        });
      }
    }
  }
  static create(a, b) {
    return new _ZodPipeline({
      in: a,
      out: b,
      typeName: ZodFirstPartyTypeKind.ZodPipeline
    });
  }
};
var ZodReadonly = class extends ZodType {
  static {
    __name(this, "ZodReadonly");
  }
  _parse(input) {
    const result = this._def.innerType._parse(input);
    const freeze = /* @__PURE__ */ __name((data) => {
      if (isValid(data)) {
        data.value = Object.freeze(data.value);
      }
      return data;
    }, "freeze");
    return isAsync(result) ? result.then((data) => freeze(data)) : freeze(result);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodReadonly.create = (type, params) => {
  return new ZodReadonly({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodReadonly,
    ...processCreateParams(params)
  });
};
function cleanParams(params, data) {
  const p = typeof params === "function" ? params(data) : typeof params === "string" ? { message: params } : params;
  const p2 = typeof p === "string" ? { message: p } : p;
  return p2;
}
__name(cleanParams, "cleanParams");
function custom(check, _params = {}, fatal) {
  if (check)
    return ZodAny.create().superRefine((data, ctx) => {
      const r = check(data);
      if (r instanceof Promise) {
        return r.then((r2) => {
          if (!r2) {
            const params = cleanParams(_params, data);
            const _fatal = params.fatal ?? fatal ?? true;
            ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
          }
        });
      }
      if (!r) {
        const params = cleanParams(_params, data);
        const _fatal = params.fatal ?? fatal ?? true;
        ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
      }
      return;
    });
  return ZodAny.create();
}
__name(custom, "custom");
var late = {
  object: ZodObject.lazycreate
};
var ZodFirstPartyTypeKind;
(function(ZodFirstPartyTypeKind2) {
  ZodFirstPartyTypeKind2["ZodString"] = "ZodString";
  ZodFirstPartyTypeKind2["ZodNumber"] = "ZodNumber";
  ZodFirstPartyTypeKind2["ZodNaN"] = "ZodNaN";
  ZodFirstPartyTypeKind2["ZodBigInt"] = "ZodBigInt";
  ZodFirstPartyTypeKind2["ZodBoolean"] = "ZodBoolean";
  ZodFirstPartyTypeKind2["ZodDate"] = "ZodDate";
  ZodFirstPartyTypeKind2["ZodSymbol"] = "ZodSymbol";
  ZodFirstPartyTypeKind2["ZodUndefined"] = "ZodUndefined";
  ZodFirstPartyTypeKind2["ZodNull"] = "ZodNull";
  ZodFirstPartyTypeKind2["ZodAny"] = "ZodAny";
  ZodFirstPartyTypeKind2["ZodUnknown"] = "ZodUnknown";
  ZodFirstPartyTypeKind2["ZodNever"] = "ZodNever";
  ZodFirstPartyTypeKind2["ZodVoid"] = "ZodVoid";
  ZodFirstPartyTypeKind2["ZodArray"] = "ZodArray";
  ZodFirstPartyTypeKind2["ZodObject"] = "ZodObject";
  ZodFirstPartyTypeKind2["ZodUnion"] = "ZodUnion";
  ZodFirstPartyTypeKind2["ZodDiscriminatedUnion"] = "ZodDiscriminatedUnion";
  ZodFirstPartyTypeKind2["ZodIntersection"] = "ZodIntersection";
  ZodFirstPartyTypeKind2["ZodTuple"] = "ZodTuple";
  ZodFirstPartyTypeKind2["ZodRecord"] = "ZodRecord";
  ZodFirstPartyTypeKind2["ZodMap"] = "ZodMap";
  ZodFirstPartyTypeKind2["ZodSet"] = "ZodSet";
  ZodFirstPartyTypeKind2["ZodFunction"] = "ZodFunction";
  ZodFirstPartyTypeKind2["ZodLazy"] = "ZodLazy";
  ZodFirstPartyTypeKind2["ZodLiteral"] = "ZodLiteral";
  ZodFirstPartyTypeKind2["ZodEnum"] = "ZodEnum";
  ZodFirstPartyTypeKind2["ZodEffects"] = "ZodEffects";
  ZodFirstPartyTypeKind2["ZodNativeEnum"] = "ZodNativeEnum";
  ZodFirstPartyTypeKind2["ZodOptional"] = "ZodOptional";
  ZodFirstPartyTypeKind2["ZodNullable"] = "ZodNullable";
  ZodFirstPartyTypeKind2["ZodDefault"] = "ZodDefault";
  ZodFirstPartyTypeKind2["ZodCatch"] = "ZodCatch";
  ZodFirstPartyTypeKind2["ZodPromise"] = "ZodPromise";
  ZodFirstPartyTypeKind2["ZodBranded"] = "ZodBranded";
  ZodFirstPartyTypeKind2["ZodPipeline"] = "ZodPipeline";
  ZodFirstPartyTypeKind2["ZodReadonly"] = "ZodReadonly";
})(ZodFirstPartyTypeKind || (ZodFirstPartyTypeKind = {}));
var instanceOfType = /* @__PURE__ */ __name((cls, params = {
  message: `Input not instance of ${cls.name}`
}) => custom((data) => data instanceof cls, params), "instanceOfType");
var stringType = ZodString.create;
var numberType = ZodNumber.create;
var nanType = ZodNaN.create;
var bigIntType = ZodBigInt.create;
var booleanType = ZodBoolean.create;
var dateType = ZodDate.create;
var symbolType = ZodSymbol.create;
var undefinedType = ZodUndefined.create;
var nullType = ZodNull.create;
var anyType = ZodAny.create;
var unknownType = ZodUnknown.create;
var neverType = ZodNever.create;
var voidType = ZodVoid.create;
var arrayType = ZodArray.create;
var objectType = ZodObject.create;
var strictObjectType = ZodObject.strictCreate;
var unionType = ZodUnion.create;
var discriminatedUnionType = ZodDiscriminatedUnion.create;
var intersectionType = ZodIntersection.create;
var tupleType = ZodTuple.create;
var recordType = ZodRecord.create;
var mapType = ZodMap.create;
var setType = ZodSet.create;
var functionType = ZodFunction.create;
var lazyType = ZodLazy.create;
var literalType = ZodLiteral.create;
var enumType = ZodEnum.create;
var nativeEnumType = ZodNativeEnum.create;
var promiseType = ZodPromise.create;
var effectsType = ZodEffects.create;
var optionalType = ZodOptional.create;
var nullableType = ZodNullable.create;
var preprocessType = ZodEffects.createWithPreprocess;
var pipelineType = ZodPipeline.create;
var ostring = /* @__PURE__ */ __name(() => stringType().optional(), "ostring");
var onumber = /* @__PURE__ */ __name(() => numberType().optional(), "onumber");
var oboolean = /* @__PURE__ */ __name(() => booleanType().optional(), "oboolean");
var coerce = {
  string: /* @__PURE__ */ __name(((arg) => ZodString.create({ ...arg, coerce: true })), "string"),
  number: /* @__PURE__ */ __name(((arg) => ZodNumber.create({ ...arg, coerce: true })), "number"),
  boolean: /* @__PURE__ */ __name(((arg) => ZodBoolean.create({
    ...arg,
    coerce: true
  })), "boolean"),
  bigint: /* @__PURE__ */ __name(((arg) => ZodBigInt.create({ ...arg, coerce: true })), "bigint"),
  date: /* @__PURE__ */ __name(((arg) => ZodDate.create({ ...arg, coerce: true })), "date")
};
var NEVER = INVALID;

// ../shared/src/schema/dump.ts
var FORMAT_VERSION = 1;
var Kind = external_exports.enum([
  "struct",
  "union",
  "enum",
  "base",
  "pointer",
  "array",
  "function",
  "modifier",
  "ref",
  "unknown"
]);
var Field = external_exports.object({
  name: external_exports.string(),
  /** Raw PDB type index of the field's declared type. */
  id: external_exports.number().int().nonnegative(),
  /** Byte offset from the start of the containing type. */
  offset: external_exports.number().int().nonnegative(),
  /** Declaration order within the containing type. */
  ordinal: external_exports.number().int().nonnegative(),
  /** Bitfield width in bits, when this field is a bitfield. */
  bitfieldWidth: external_exports.number().int().positive().optional(),
  /** Byte offset of the bitfield storage unit, when a bitfield. */
  storageOffset: external_exports.number().int().nonnegative().optional()
});
var Symbol2 = external_exports.object({
  name: external_exports.string().min(1),
  /** Relative virtual address, hex without 0x prefix is NOT allowed — plain number. */
  rva: external_exports.number().int().nonnegative(),
  /** PE section name, e.g. ".text". */
  section: external_exports.string().min(1)
});
var Type = external_exports.object({
  /** Position-qualified name for anonymous types: `__unnamed@<parent>+<ordinal>`. */
  name: external_exports.string(),
  /** Raw PDB type index (provenance). */
  id: external_exports.number().int().nonnegative(),
  kind: Kind,
  sizeof: external_exports.number().int().nonnegative(),
  isConst: external_exports.boolean().optional(),
  isVolatile: external_exports.boolean().optional(),
  data: external_exports.array(Field).default([])
});
var Dump = external_exports.object({
  /** Breaking format major; consumers MUST reject format > supported. */
  format: external_exports.literal(FORMAT_VERSION),
  /** Additive revision; consumers ignore unknown additive fields. */
  revision: external_exports.number().int().nonnegative(),
  family: external_exports.string(),
  osname: external_exports.string(),
  buildnumber: external_exports.string(),
  arch: external_exports.enum(["x86", "x64", "arm64"]),
  timestamp: external_exports.number().int().nonnegative(),
  /** PDB GUID (with dashes) — provenance the original Vergilius never recorded. */
  pdbGuid: external_exports.string().uuid(),
  /** PDB age. */
  pdbAge: external_exports.number().int().nonnegative(),
  /** Content hash over the canonical type+symbol set; equal hash = skip republish. */
  buildHash: external_exports.string().length(64),
  types: external_exports.array(Type),
  symbols: external_exports.array(Symbol2).default([])
});

// ../shared/src/primitives.ts
function isPrimitiveIndex(typeIndex) {
  return typeIndex > 0 && typeIndex < 4096;
}
__name(isPrimitiveIndex, "isPrimitiveIndex");
function isPrimitivePointer(typeIndex) {
  return isPrimitiveIndex(typeIndex) && (typeIndex & 3840) !== 0;
}
__name(isPrimitivePointer, "isPrimitivePointer");
var KIND_NAMES = {
  3: "VOID",
  8: "HRESULT",
  16: "CHAR",
  32: "UCHAR",
  112: "CHAR",
  // T_RCHAR — plain char
  113: "WCHAR",
  122: "CHAR16",
  123: "CHAR32",
  104: "CHAR",
  // T_INT1
  105: "UCHAR",
  // T_UINT1
  17: "SHORT",
  33: "USHORT",
  114: "SHORT",
  // T_INT2
  115: "USHORT",
  // T_UINT2
  18: "LONG",
  34: "ULONG",
  116: "LONG",
  // T_INT4
  117: "ULONG",
  // T_UINT4
  19: "LONGLONG",
  35: "ULONGLONG",
  118: "LONGLONG",
  // T_INT8
  119: "ULONGLONG",
  // T_UINT8
  20: "INT128",
  // T_OCTA
  36: "UINT128",
  // T_UOCTA
  120: "INT128",
  121: "UINT128",
  70: "FLOAT16",
  // T_REAL16
  64: "FLOAT",
  // T_REAL32
  69: "FLOAT32PP",
  68: "FLOAT48",
  65: "DOUBLE",
  // T_REAL64
  66: "FLOAT80",
  67: "FLOAT128",
  80: "COMPLEX32",
  81: "COMPLEX64",
  82: "COMPLEX80",
  83: "COMPLEX128",
  48: "BOOL8",
  49: "BOOL16",
  50: "BOOL",
  // T_BOOL32
  51: "BOOL64"
};
function kindBits(typeIndex) {
  return typeIndex & 255;
}
__name(kindBits, "kindBits");
function primitiveScalarName(typeIndex) {
  if (!isPrimitiveIndex(typeIndex)) return null;
  return KIND_NAMES[kindBits(typeIndex)] ?? null;
}
__name(primitiveScalarName, "primitiveScalarName");
function primitiveName(typeIndex) {
  const base = primitiveScalarName(typeIndex);
  if (base == null) return null;
  return isPrimitivePointer(typeIndex) ? `${base}*` : base;
}
__name(primitiveName, "primitiveName");

// ../shared/src/typerefs.ts
function typeDisplayName(typeIndex, table) {
  if (isPrimitiveIndex(typeIndex)) return primitiveName(typeIndex);
  const row = table[String(typeIndex)];
  if (!row) return null;
  switch (row.k) {
    case "base":
      return row.n ?? null;
    case "pointer": {
      const target = row.u != null ? typeDisplayName(row.u, table) : null;
      return target == null ? null : `${target}*`;
    }
    case "modifier": {
      const inner = row.u != null ? typeDisplayName(row.u, table) : null;
      return inner;
    }
    case "array": {
      const el = row.u != null ? typeDisplayName(row.u, table) : null;
      if (el == null) return null;
      const dims = (row.d ?? []).map((d) => `[${d}]`).join("");
      return `${el}${dims}`;
    }
    case "struct":
    case "union":
    case "enum":
      return row.n ? `${row.k} ${row.n}` : row.k;
    default:
      return row.n ?? null;
  }
}
__name(typeDisplayName, "typeDisplayName");

// ../shared/src/fieldpaths.ts
function splitSpec(spec) {
  const parts = spec.trim().split(".").filter((p) => p.length > 0);
  if (parts.length < 2) return null;
  return { typeName: parts[0], path: parts.slice(1) };
}
__name(splitSpec, "splitSpec");
function resolveFieldPath(dump, spec) {
  const parsed = splitSpec(spec);
  if (!parsed) return { error: "spec must be <type>.<field>[.<field>\u2026]" };
  const { typeName, path } = parsed;
  const byName = new Map(dump.types.map((t) => [t.name, t]));
  let current = byName.get(typeName);
  if (!current) return { error: `type ${typeName} not in this build` };
  let absolute = 0;
  for (let i = 0; i < path.length; i++) {
    const segment = path[i];
    const row = current.data.find((f) => f.name === segment);
    if (!row) return { error: `no field ${segment} in ${current.name}` };
    absolute += row.offset;
    const isLeaf = i === path.length - 1;
    if (isLeaf) {
      return {
        resolved: {
          type: typeName,
          fieldPath: path.join("."),
          absoluteOffset: absolute,
          typeName: typeDisplayName(row.id, dump.typeTable),
          bitfieldWidth: row.bitfieldWidth
        }
      };
    }
    const nextName = dump.typeTable[String(row.id)]?.n;
    if (!nextName) {
      return {
        error: `${segment} is not a named aggregate; cannot descend into ${path[i + 1]}`
      };
    }
    const next = byName.get(nextName);
    if (!next) return { error: `nested type ${nextName} not published in this build` };
    current = next;
  }
  return { error: "empty path" };
}
__name(resolveFieldPath, "resolveFieldPath");
function diffFieldPaths(from, to, specs) {
  return specs.map((spec) => {
    const a = resolveFieldPath(from, spec);
    const b = resolveFieldPath(to, spec);
    const type = spec.trim().split(".")[0] ?? spec;
    const fieldPath = spec.trim().split(".").slice(1).join(".");
    if (!a.resolved && !b.resolved) {
      return {
        spec,
        kind: "UNRESOLVED",
        type,
        fieldPath,
        detail: a.error ?? b.error
      };
    }
    if (!a.resolved && b.resolved) {
      return {
        spec,
        kind: "ADDED",
        type,
        fieldPath,
        toOffset: b.resolved.absoluteOffset,
        toType: b.resolved.typeName,
        bitfieldWidth: b.resolved.bitfieldWidth
      };
    }
    if (a.resolved && !b.resolved) {
      return {
        spec,
        kind: "REMOVED",
        type,
        fieldPath,
        fromOffset: a.resolved.absoluteOffset,
        fromType: a.resolved.typeName,
        bitfieldWidth: a.resolved.bitfieldWidth,
        detail: b.error
      };
    }
    const fa = a.resolved;
    const fb = b.resolved;
    if (fa.absoluteOffset !== fb.absoluteOffset) {
      return {
        spec,
        kind: "MOVED",
        type,
        fieldPath,
        fromOffset: fa.absoluteOffset,
        toOffset: fb.absoluteOffset,
        offsetDelta: fb.absoluteOffset - fa.absoluteOffset,
        fromType: fa.typeName,
        toType: fb.typeName,
        bitfieldWidth: fb.bitfieldWidth ?? fa.bitfieldWidth
      };
    }
    if (fa.typeName !== fb.typeName) {
      return {
        spec,
        kind: "TYPE_CHANGED",
        type,
        fieldPath,
        fromOffset: fa.absoluteOffset,
        toOffset: fb.absoluteOffset,
        fromType: fa.typeName,
        toType: fb.typeName,
        bitfieldWidth: fb.bitfieldWidth ?? fa.bitfieldWidth
      };
    }
    return {
      spec,
      kind: "UNCHANGED",
      type,
      fieldPath,
      fromOffset: fa.absoluteOffset,
      toOffset: fb.absoluteOffset,
      offsetDelta: 0,
      fromType: fa.typeName,
      toType: fb.typeName,
      bitfieldWidth: fb.bitfieldWidth ?? fa.bitfieldWidth
    };
  });
}
__name(diffFieldPaths, "diffFieldPaths");

// ../shared/src/schema/records.ts
var RecordKind = external_exports.enum([
  "struct",
  "union",
  "enum",
  "class",
  "member",
  "enumerate",
  "fieldlist",
  "bitfield",
  "pointer",
  "array",
  "procedure",
  "arglist",
  "modifier",
  "base",
  "nested",
  "methodlist",
  "unknown"
]);
var UnknownRecord = external_exports.object({
  kind: external_exports.literal("unknown"),
  leafId: external_exports.number().int().nonnegative(),
  raw: external_exports.string()
});
var Record = external_exports.object({
  /** Sequential type index within the TPI stream. */
  typeIndex: external_exports.number().int().nonnegative(),
  kind: RecordKind,
  name: external_exports.string().nullable().optional(),
  /** Forward declaration marker (struct/class/union appear twice: fwd + def). */
  forwardDecl: external_exports.boolean().optional(),
  sizeof: external_exports.number().int().nonnegative().optional(),
  /** Payload depends on kind; vergilize interprets per kind. */
  data: external_exports.array(external_exports.unknown()).default([]),
  /** Pointer/array/modifier/procedure target type index. */
  underlying_type: external_exports.number().int().nonnegative().nullable().optional(),
  /** Aggregate: the fieldlist record's index. */
  fields: external_exports.number().int().nonnegative().nullable().optional(),
  isConst: external_exports.boolean().optional(),
  isVolatile: external_exports.boolean().optional(),
  /** Present when the record is one of the known-opaque kinds. */
  unknown: UnknownRecord.optional()
});
var PublicSymbol = external_exports.object({
  name: external_exports.string().min(1),
  rva: external_exports.number().int().nonnegative(),
  section: external_exports.string().min(1)
});
var PdbEnvelope = external_exports.object({
  schemaVersion: external_exports.literal(1),
  pdbGuid: external_exports.string().uuid(),
  pdbAge: external_exports.number().int().nonnegative(),
  /** TPI header-declared record count, for the record-count band invariant. */
  declaredTypeCount: external_exports.number().int().nonnegative(),
  records: external_exports.array(Record),
  publics: external_exports.array(PublicSymbol)
});

// ../shared/src/diff/TypeDiffer.ts
function decl(node) {
  switch (node.kind) {
    case "base":
      return node.base ?? node.name ?? node.kind;
    case "ref":
      return `${node.base ?? "struct"} ${node.name}`;
    case "pointer": {
      const mod = "";
      return decl(node.targetType) + "*" + mod;
    }
    case "array":
      return decl(node.element);
    default:
      return `${node.kind} ${node.name ?? ""}`.trim();
  }
}
__name(decl, "decl");
function diff(from, to, path = "") {
  const out = [];
  if (from == null && to == null) return out;
  if (from == null || to == null || from.kind !== to.kind) {
    out.push({
      path,
      kind: "TYPE_CHANGED" /* TYPE_CHANGED */,
      fromType: from ? decl(from) : void 0,
      toType: to ? decl(to) : void 0,
      detail: `whole type ${from == null ? "added" : "removed"}`
    });
    return out;
  }
  walk(from, to, path, out);
  return out;
}
__name(diff, "diff");
function walk(from, to, path, out) {
  switch (to.kind) {
    case "struct":
    case "union":
      diffFields(from.fields ?? [], to.fields ?? [], path, out);
      break;
    case "enum":
      diffConstants(from.constants ?? [], to.constants ?? [], path, out);
      break;
    case "pointer":
      walk(from.targetType, to.targetType, path + "*", out);
      break;
    case "array": {
      if (from.count != null && to.count != null && from.count !== to.count) {
        out.push({
          path,
          kind: "TYPE_CHANGED" /* TYPE_CHANGED */,
          fromType: `[${from.count}]`,
          toType: `[${to.count}]`,
          detail: `array count ${from.count} -> ${to.count}`
        });
      }
      walk(from.element, to.element, path, out);
      break;
    }
    default: {
      const fd = decl(from);
      const td = decl(to);
      if (fd !== td) {
        out.push({ path, kind: "TYPE_CHANGED" /* TYPE_CHANGED */, fromType: fd, toType: td });
      }
    }
  }
}
__name(walk, "walk");
function diffFields(from, to, path, out) {
  const toByName = /* @__PURE__ */ new Map();
  let anonIdx = 0;
  for (const f of to) {
    if (f.name != null) toByName.set(f.name, f);
  }
  const toAnon = /* @__PURE__ */ new Map();
  for (const f of to) {
    if (f.name == null) toAnon.set(anonIdx++, f);
  }
  let anonPos = 0;
  const fromNames = /* @__PURE__ */ new Set();
  for (const fromField of from) {
    if (fromField.name != null) fromNames.add(fromField.name);
    const fieldPath = path + (fromField.name != null ? fromField.name : `<anon#${anonPos}>`);
    anonPos++;
    const toField = fromField.name != null ? toByName.get(fromField.name) : toAnon.get(anonPos - 1);
    if (toField == null) {
      out.push({
        path: fieldPath,
        kind: "REMOVED" /* REMOVED */,
        fromOffset: fromField.offset,
        fromType: decl(fromField.type)
      });
      continue;
    }
    compareMatched(fieldPath, fromField, toField, out);
  }
  for (const toField of to) {
    if (toField.name != null && !fromNames.has(toField.name)) {
      out.push({
        path: path + toField.name,
        kind: "ADDED" /* ADDED */,
        toOffset: toField.offset,
        toType: decl(toField.type)
      });
    }
  }
}
__name(diffFields, "diffFields");
function compareMatched(fieldPath, fromField, toField, out) {
  const delta = toField.offset - fromField.offset;
  if (delta !== 0) {
    out.push({
      path: fieldPath,
      kind: "MOVED" /* MOVED */,
      fromOffset: fromField.offset,
      toOffset: toField.offset,
      offsetDelta: delta
    });
  }
  if (fromField.bitfieldWidth !== toField.bitfieldWidth) {
    out.push({
      path: fieldPath,
      kind: "BITFIELD_CHANGED" /* BITFIELD_CHANGED */,
      fromType: fromField.bitfieldWidth != null ? `width ${fromField.bitfieldWidth}` : void 0,
      toType: toField.bitfieldWidth != null ? `width ${toField.bitfieldWidth}` : void 0
    });
  }
  const fromType = fromField.type;
  const toType = toField.type;
  const bothAnonymous = fromType.name == null && toType.name == null && fromType.kind === toType.kind && ["struct", "union", "array", "pointer", "enum"].includes(fromType.kind);
  if (bothAnonymous) {
    walk(fromType, toType, fieldPath + ".", out);
    return;
  }
  const fd = decl(fromType);
  const td = decl(toType);
  if (fd !== td) {
    out.push({ path: fieldPath, kind: "TYPE_CHANGED" /* TYPE_CHANGED */, fromType: fd, toType: td });
  }
}
__name(compareMatched, "compareMatched");
function diffConstants(from, to, path, out) {
  const toValues = new Map(to.map((c) => [c.name, c.value]));
  const fromNames = new Set(from.map((c) => c.name));
  for (const c of from) {
    const toValue = toValues.get(c.name);
    if (toValue == null) {
      out.push({ path: path + c.name, kind: "REMOVED" /* REMOVED */, fromType: `value ${c.value}` });
    } else if (toValue !== c.value) {
      out.push({
        path: path + c.name,
        kind: "VALUE_CHANGED" /* VALUE_CHANGED */,
        fromType: `value ${c.value}`,
        toType: `value ${toValue}`
      });
    }
  }
  for (const c of to) {
    if (!fromNames.has(c.name)) {
      out.push({ path: path + c.name, kind: "ADDED" /* ADDED */, toType: `value ${c.value}` });
    }
  }
}
__name(diffConstants, "diffConstants");

// ../shared/src/diff/SymbolDiffer.ts
function diffSymbols(from, to, options = {}) {
  const { includeRva = false, only } = options;
  if (only && only.length > 0) {
    const wanted = new Set(only);
    const fromMap = new Map(from.filter((s) => wanted.has(s.name)).map((s) => [s.name, s]));
    const toMap = new Map(to.filter((s) => wanted.has(s.name)).map((s) => [s.name, s]));
    const out2 = [];
    for (const name of [...wanted].sort()) {
      const a = fromMap.get(name);
      const b = toMap.get(name);
      if (!a && !b) {
        out2.push({ name, kind: "NOT_FOUND" });
      } else if (!a && b) {
        out2.push({ name, kind: "ADDED", rva: b.rva, toRva: b.rva });
      } else if (a && !b) {
        out2.push({ name, kind: "REMOVED", rva: a.rva, fromRva: a.rva });
      } else if (a.rva !== b.rva) {
        out2.push({
          name,
          kind: "MOVED",
          rva: b.rva,
          fromRva: a.rva,
          toRva: b.rva,
          rvaDelta: b.rva - a.rva
        });
      } else {
        out2.push({ name, kind: "UNCHANGED", rva: b.rva, fromRva: a.rva, toRva: b.rva, rvaDelta: 0 });
      }
    }
    return out2;
  }
  const out = [];
  const fromNames = new Set(from.map((s) => s.name));
  const toNames = new Map(to.map((s) => [s.name, s]));
  for (const s of from) {
    if (!toNames.has(s.name)) {
      out.push(
        includeRva ? { name: s.name, kind: "REMOVED", fromRva: s.rva } : { name: s.name, kind: "REMOVED" }
      );
    }
  }
  for (const s of to) {
    if (!fromNames.has(s.name)) {
      out.push(
        includeRva ? { name: s.name, kind: "ADDED", rva: s.rva, toRva: s.rva } : { name: s.name, kind: "ADDED", rva: s.rva }
      );
    }
  }
  if (includeRva) {
    for (const s of to) {
      if (!fromNames.has(s.name)) continue;
      const before = from.find((f) => f.name === s.name);
      if (before.rva === s.rva) continue;
      out.push({
        name: s.name,
        kind: "MOVED",
        rva: s.rva,
        fromRva: before.rva,
        toRva: s.rva,
        rvaDelta: s.rva - before.rva
      });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}
__name(diffSymbols, "diffSymbols");

// ../shared/src/diff/DumpAdapter.ts
var MAX_DEPTH = 24;
var DumpAdapter = class _DumpAdapter {
  constructor(dump) {
    this.dump = dump;
    this.table = new Map(
      Object.entries(dump.typeTable).map(([ti, row]) => [Number(ti), row])
    );
    this.byName = new Map(dump.types.map((t) => [t.name, t]));
  }
  dump;
  static {
    __name(this, "DumpAdapter");
  }
  table;
  byName;
  /** Anon rows cached per (parent, memberTypeIndex) to keep trees finite. */
  anonCache = /* @__PURE__ */ new Map();
  /** The named aggregate as a top-level TypeLike (inline fields, refs at members). */
  typeByName(name) {
    const t = this.byName.get(name);
    if (!t) return null;
    return this.aggregate(t, 0);
  }
  aggregate(t, depth) {
    return {
      kind: t.kind === "enum" ? "enum" : t.kind,
      name: t.name,
      sizeof: t.sizeof,
      fields: t.data.map((f) => ({
        name: f.name.startsWith("__unnamed@") ? null : f.name,
        offset: f.offset,
        bitfieldWidth: f.bitfieldWidth,
        type: this.resolve(f.id, depth + 1)
      }))
    };
  }
  /**
   * Resolves a member's type index to a TypeLike. Chases modifiers and
   * forward-decls FIRST (the G-DIFF rule); named aggregates become REFs
   * (the structural cycle cut); anonymous aggregates inline.
   */
  resolve(ti, depth) {
    if (depth > MAX_DEPTH) return { kind: "base", name: "\u2026" };
    let row = this.table.get(ti);
    let hops = 0;
    while (row && hops < 8) {
      if (row.k === "modifier" && row.u != null) {
        ti = row.u;
        row = this.table.get(ti);
        hops++;
        continue;
      }
      if ((row.k === "struct" || row.k === "union" || row.k === "enum") && row.n) {
        const def = this.byName.get(row.n);
        if (def) {
          return { kind: "ref", name: row.n, base: row.k, fields: [] };
        }
        return { kind: "ref", name: row.n, base: row.k, fields: [] };
      }
      break;
    }
    if (!row) return { kind: "base", name: `t${ti}` };
    switch (row.k) {
      case "struct":
      case "union": {
        if (row.n) {
          return { kind: "ref", name: row.n, base: row.k, fields: [] };
        }
        return { kind: row.k, name: null, fields: [] };
      }
      case "enum":
        return { kind: "enum", name: row.n ?? null, fields: [], constants: [] };
      case "pointer": {
        const target = row.u != null ? this.table.get(row.u) : void 0;
        if (target && (target.k === "struct" || target.k === "union") && target.n) {
          return {
            kind: "pointer",
            name: null,
            targetType: { kind: "ref", name: target.n, base: target.k, fields: [] }
          };
        }
        if (target && (target.k === "struct" || target.k === "union")) {
          return { kind: "pointer", name: null, targetType: { kind: target.k, name: null, fields: [] } };
        }
        return {
          kind: "pointer",
          name: null,
          targetType: row.u != null ? this.resolve(row.u, depth + 1) : { kind: "base", name: "void" }
        };
      }
      case "array":
        return {
          kind: "array",
          name: null,
          element: row.u != null ? this.resolve(row.u, depth + 1) : { kind: "base", name: "?" },
          count: row.d && row.d.length > 0 ? row.d[0] : null
        };
      default:
        return { kind: "base", name: row.n ?? `t${ti}` };
    }
  }
  /** Convenience: diff one named type between two dumps. */
  static diffType(a, b, name) {
    const ta = new _DumpAdapter(a).typeByName(name);
    const tb = new _DumpAdapter(b).typeByName(name);
    if (!ta || !tb) {
      return [
        {
          path: name,
          kind: "TYPE_CHANGED" /* TYPE_CHANGED */,
          detail: `whole type ${!ta ? "added" : "removed"} (present in ${!ta ? "newer" : "older"} build only)`
        }
      ];
    }
    return diff(ta, tb);
  }
};

// ../shared/src/version.ts
function parseVersion(label) {
  const m = /^\d+\.\d+\.(\d+)(?:\.(\d+))?/.exec(label.trim());
  if (!m) return null;
  return { build: Number(m[1]), ubr: m[2] != null ? Number(m[2]) : 0 };
}
__name(parseVersion, "parseVersion");
function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return a.localeCompare(b);
  return va.build - vb.build || va.ubr - vb.ubr;
}
__name(compareVersions, "compareVersions");

// ../shared/src/diff/TimelinePseudocode.ts
function winverAtLeast(v) {
  return `WINVER_AT_LEAST(${v.build}, ${v.ubr})`;
}
__name(winverAtLeast, "winverAtLeast");
var WINVER_MACRO = [
  "// Compare against a full Windows version (build + UBR).",
  "//   buildNumber: RtlGetVersion(&vi); vi.dwBuildNumber",
  "//   ubr:         HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\UBR",
  "//                (0 when absent \u2014 older builds do not always set it)",
  "#define WINVER_AT_LEAST(b, u) \\",
  "    (buildNumber > (b) || (buildNumber == (b) && ubr >= (u)))"
].join("\n");

// ../shared/src/diff/DiffPseudocode.ts
function generateDiffPseudocode(ctx, changes) {
  const out = [];
  out.push(`// ${ctx.typeName}: layout comparison`);
  out.push(`//   from: ${ctx.fromBuild}${sizeSuffix(ctx.fromSize)}`);
  out.push(`//   to:   ${ctx.toBuild}${sizeSuffix(ctx.toSize)}`);
  if (ctx.fromSize != null && ctx.toSize != null && ctx.fromSize !== ctx.toSize) {
    const delta = ctx.toSize - ctx.fromSize;
    out.push(
      `// sizeof changed by ${delta >= 0 ? "+" : ""}${delta} bytes (0x${hex(ctx.fromSize)} -> 0x${hex(ctx.toSize)})`
    );
  }
  if (changes.length === 0) {
    out.push("");
    out.push("// No differences between builds.");
    return out.join("\n") + "\n";
  }
  const moved = changes.filter((c) => c.kind === "MOVED" /* MOVED */);
  const added = changes.filter((c) => c.kind === "ADDED" /* ADDED */);
  const removed = changes.filter((c) => c.kind === "REMOVED" /* REMOVED */);
  const typed = changes.filter(
    (c) => c.kind === "TYPE_CHANGED" /* TYPE_CHANGED */ || c.kind === "BITFIELD_CHANGED" /* BITFIELD_CHANGED */ || c.kind === "VALUE_CHANGED" /* VALUE_CHANGED */
  );
  insertionAnalysis(out, added, moved);
  branch(out, ctx, moved, typed);
  notes(out, added, removed, typed);
  return out.join("\n") + "\n";
}
__name(generateDiffPseudocode, "generateDiffPseudocode");
function sizeSuffix(size) {
  return size != null ? ` (sizeof 0x${hex(size)})` : "";
}
__name(sizeSuffix, "sizeSuffix");
function insertionAnalysis(out, added, moved) {
  if (added.length === 0 && moved.length === 0) return;
  for (const add of added) {
    if (add.toOffset == null) continue;
    const insertAt = add.toOffset;
    const shifted = moved.filter((m) => m.fromOffset != null && m.fromOffset >= insertAt);
    if (shifted.length === 0) continue;
    const deltas = shifted.map((c) => c.offsetDelta ?? 0);
    const uniform = deltas.every((d) => d === deltas[0]) ? deltas[0] : null;
    const insertedType = add.toType == null ? "" : `${add.toType} `;
    out.push("");
    let line = `// A new field (${insertedType}) was inserted at 0x${hex(insertAt)}; every field at or after 0x${hex(insertAt)} shifted`;
    if (uniform != null) line += ` uniformly by ${uniform >= 0 ? "+" : ""}${uniform} bytes`;
    out.push(line + ".");
  }
}
__name(insertionAnalysis, "insertionAnalysis");
function branch(out, ctx, moved, typed) {
  if (moved.length === 0 && typed.length === 0) return;
  const to = parseVersion(ctx.toBuild);
  const from = parseVersion(ctx.fromBuild);
  if (to == null || from == null) return;
  out.push("");
  out.push(WINVER_MACRO);
  out.push("");
  out.push(`if (${winverAtLeast(to)}) {`);
  for (const c of typed) {
    if (c.kind === "TYPE_CHANGED" /* TYPE_CHANGED */ && c.detail === "whole type removed") continue;
    out.push(`    // ${c.path}: ${c.fromType ?? "?"} -> ${c.toType ?? "?"}`);
  }
  for (const c of moved) {
    const last = lastSegment(c.path);
    out.push(
      `    ${camel2(last)} = *(typeof(${last})*)(base + 0x${hex(c.toOffset ?? 0)});`
    );
  }
  out.push(`} else if (${winverAtLeast(from)}) {`);
  for (const c of moved) {
    const last = lastSegment(c.path);
    out.push(
      `    ${camel2(last)} = *(typeof(${last})*)(base + 0x${hex(c.fromOffset ?? 0)});`
    );
  }
  out.push("}");
}
__name(branch, "branch");
function notes(out, added, removed, typed) {
  if (added.length > 0) {
    out.push("");
    out.push("// Added:");
    for (const c of added) {
      let line = `//   + ${c.path}`;
      if (c.toOffset != null) line += ` @ 0x${hex(c.toOffset)}`;
      if (c.toType != null) line += ` (${c.toType})`;
      out.push(line);
    }
  }
  if (removed.length > 0) {
    out.push("");
    out.push("// Removed:");
    for (const c of removed) {
      let line = `//   - ${c.path}`;
      if (c.fromOffset != null) line += ` @ 0x${hex(c.fromOffset)}`;
      if (c.fromType != null) line += ` (${c.fromType})`;
      out.push(line);
    }
  }
  if (typed.length > 0) {
    out.push("");
    out.push("// Type/value changes:");
    for (const c of typed) {
      let line = `//   ~ ${c.path}: ${c.fromType ?? "?"} -> ${c.toType ?? "?"}`;
      if (c.detail != null) line += ` (${c.detail})`;
      out.push(line);
    }
  }
}
__name(notes, "notes");
function lastSegment(path) {
  const cleaned = path.replace(/\*/g, "").replace(/\./g, "");
  const lt = cleaned.lastIndexOf("<");
  const tail = lt >= 0 ? cleaned.slice(lt + 1) : cleaned;
  return tail.length > 0 ? tail : "field";
}
__name(lastSegment, "lastSegment");
function camel2(name) {
  const cleaned = name.replace(/[^A-Za-z0-9]/g, "");
  if (cleaned.length === 0) return "field";
  return cleaned[0].toLowerCase() + cleaned.slice(1);
}
__name(camel2, "camel");
function hex(n) {
  return n.toString(16);
}
__name(hex, "hex");

// ../shared/src/diff/ConstantPseudocode.ts
function hex2(n) {
  return n.toString(16);
}
__name(hex2, "hex");
function ident(spec) {
  const cleaned = spec.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "value";
}
__name(ident, "ident");
function header(lines, title, builds) {
  lines.push(`// ${title}`);
  for (const b of builds) {
    const v = b.value == null ? "unresolved" : `0x${hex2(b.value)}`;
    lines.push(`//   ${b.label}: ${v}${b.note ? ` (${b.note})` : ""}`);
  }
}
__name(header, "header");
function dispatch(lines, fnName, builds, returnType, missing) {
  const known = builds.filter((b) => b.value != null);
  lines.push("");
  if (known.length > 0 && known.every((b) => b.value === known[0].value)) {
    lines.push(`#define ${fnName.toUpperCase()} 0x${hex2(known[0].value)}`);
    return;
  }
  const versions = known.map((b) => ({ version: parseVersion(b.label), value: b.value })).filter(
    (b) => b.version != null
  ).sort(
    (a, b) => a.version.build - b.version.build || a.version.ubr - b.version.ubr
  );
  lines.push(WINVER_MACRO);
  lines.push("");
  lines.push(`${returnType} ${fnName}(uint32_t buildNumber, uint32_t ubr) {`);
  if (versions.length === 0) {
    lines.push(`    return ${missing};`);
  } else {
    for (const b of [...versions].reverse()) {
      lines.push(`    if (${winverAtLeast(b.version)}) return 0x${hex2(b.value)};`);
    }
    lines.push(`    return ${missing}; // build not in this range`);
  }
  lines.push("}");
}
__name(dispatch, "dispatch");
function generateSymbolPseudocode(from, to, changes) {
  const lines = [];
  const requested = changes.length > 0;
  if (!requested) {
    lines.push("// No symbols requested.");
    return lines.join("\n") + "\n";
  }
  const fnName = changes.length === 1 ? `${ident(changes[0].name)}_rva` : "symbol_rva";
  if (changes.length === 1) {
    const c = changes[0];
    const builds = [];
    if (c.fromRva != null) builds.push({ label: from, value: c.fromRva });
    if (c.toRva != null) builds.push({ label: to, value: c.toRva });
    header(lines, `${c.name}: RVA across builds`, builds);
    if (c.kind === "MOVED" && c.rvaDelta != null) {
      lines.push(
        `// moved ${c.rvaDelta >= 0 ? "+" : ""}${c.rvaDelta} (0x${hex2(c.fromRva ?? 0)} -> 0x${hex2(c.toRva ?? 0)})`
      );
    } else if (c.kind === "UNCHANGED") {
      lines.push(`// unchanged: 0x${hex2(c.toRva ?? 0)} in both builds`);
    } else if (c.kind === "NOT_FOUND") {
      lines.push("// not found in either build (check the spelling)");
    }
    dispatch(lines, fnName, builds, "uintptr_t", "0");
    return lines.join("\n") + "\n";
  }
  lines.push(`// ${changes.length} symbols: RVA across builds`);
  lines.push(`//   from: ${from}`);
  lines.push(`//   to:   ${to}`);
  const moved = changes.filter((c) => c.kind === "MOVED").length;
  const absent = changes.filter((c) => c.kind === "NOT_FOUND").length;
  if (moved > 0) lines.push(`// ${moved} moved between these builds`);
  if (absent > 0) lines.push(`// ${absent} not found in either build`);
  lines.push("");
  lines.push("// Per-symbol RVAs; each returns 0 when absent.");
  for (const c of changes) {
    const builds = [];
    if (c.fromRva != null) builds.push({ label: from, value: c.fromRva });
    if (c.toRva != null) builds.push({ label: to, value: c.toRva });
    const delta = c.kind === "MOVED" && c.rvaDelta != null ? ` // moved ${c.rvaDelta >= 0 ? "+" : ""}${c.rvaDelta}` : c.kind === "NOT_FOUND" ? " // not found in either build" : "";
    lines.push("");
    lines.push(`// ${c.name}${delta}`);
    if (builds.length === 0) {
      lines.push(`uintptr_t ${ident(c.name)}_rva(uint32_t build) {`);
      lines.push("    return 0; // not present in either build");
      lines.push("}");
      continue;
    }
    dispatch(lines, `${ident(c.name)}_rva`, builds, "uintptr_t", "0");
  }
  return lines.join("\n") + "\n";
}
__name(generateSymbolPseudocode, "generateSymbolPseudocode");
function generateFieldPathPseudocode(from, to, changes) {
  const lines = [];
  if (changes.length === 0) {
    lines.push("// No field paths requested.");
    return lines.join("\n") + "\n";
  }
  if (changes.length === 1) {
    const c = changes[0];
    const builds = [];
    if (c.fromOffset != null) builds.push({ label: from, value: c.fromOffset });
    if (c.toOffset != null) builds.push({ label: to, value: c.toOffset });
    header(lines, `${c.spec}: offset across builds`, builds);
    if (c.kind === "MOVED" && c.offsetDelta != null) {
      lines.push(
        `// moved ${c.offsetDelta >= 0 ? "+" : ""}${c.offsetDelta} (0x${hex2(c.fromOffset ?? 0)} -> 0x${hex2(c.toOffset ?? 0)})`
      );
    } else if (c.kind === "UNCHANGED") {
      lines.push(`// unchanged: 0x${hex2(c.toOffset ?? 0)} in both builds`);
    } else if (c.kind === "UNRESOLVED") {
      lines.push(`// ${c.detail ?? "did not resolve in either build"}`);
    }
    if (c.toType != null) lines.push(`// type: ${c.toType}`);
    dispatch(lines, `${ident(c.spec)}_offset`, builds, "size_t", "SIZE_MAX");
    return lines.join("\n") + "\n";
  }
  lines.push(`// ${changes.length} field paths: absolute offset across builds`);
  lines.push(`//   from: ${from}`);
  lines.push(`//   to:   ${to}`);
  const moved = changes.filter((c) => c.kind === "MOVED").length;
  const unresolved = changes.filter((c) => c.kind === "UNRESOLVED").length;
  if (moved > 0) lines.push(`// ${moved} moved between these builds`);
  if (unresolved > 0) lines.push(`// ${unresolved} did not resolve`);
  lines.push("");
  lines.push("// Offsets are absolute from the start of the root type.");
  for (const c of changes) {
    const builds = [];
    if (c.fromOffset != null) builds.push({ label: from, value: c.fromOffset });
    if (c.toOffset != null) builds.push({ label: to, value: c.toOffset });
    lines.push("");
    const delta = c.kind === "MOVED" && c.offsetDelta != null ? ` // moved ${c.offsetDelta >= 0 ? "+" : ""}${c.offsetDelta}` : c.kind === "UNRESOLVED" ? ` // ${c.detail ?? "unresolved"}` : c.toType != null ? ` // ${c.toType}` : "";
    lines.push(`// ${c.spec}${delta}`);
    dispatch(lines, `${ident(c.spec)}_offset`, builds, "size_t", "SIZE_MAX");
  }
  return lines.join("\n") + "\n";
}
__name(generateFieldPathPseudocode, "generateFieldPathPseudocode");

// ../shared/src/timeline-index.ts
function stateAt(index, build) {
  const order = index.states.map((s) => s.from);
  const i = order.indexOf(build);
  if (i >= 0) return index.states[i];
  let best = null;
  for (const s of index.states) {
    if (compareVersions(s.from, build) <= 0) best = s;
  }
  return best;
}
__name(stateAt, "stateAt");
function statesInRange(index, from, to) {
  const out = [];
  for (const s of index.states) {
    if (compareVersions(s.from, to) > 0) break;
    out.push(s);
  }
  const covering = out.filter((s) => compareVersions(s.from, from) <= 0);
  const after = out.filter((s) => compareVersions(s.from, from) > 0);
  return covering.length > 0 ? [covering[covering.length - 1], ...after] : after;
}
__name(statesInRange, "statesInRange");
function selectFields(states, fields) {
  if (fields && fields.length > 0) return [...new Set(fields)];
  const all = /* @__PURE__ */ new Set();
  for (const s of states) for (const n of Object.keys(s.fields)) all.add(n);
  return [...all].sort();
}
__name(selectFields, "selectFields");
function resolveNestedPath(indexes, rootType, path) {
  const root = indexes.get(rootType);
  if (!root) return null;
  const totals = [];
  for (const rootState of root.states) {
    let typeName = rootType;
    let build = rootState.from;
    let total = 0;
    for (let i = 0; i < path.length; i++) {
      const segment = path[i];
      const idx = indexes.get(typeName);
      if (!idx) {
        total = null;
        break;
      }
      const state = stateAt(idx, build);
      if (!state) {
        total = null;
        break;
      }
      const offset = state.fields[segment];
      if (offset == null) {
        total = null;
        break;
      }
      total += offset;
      if (i === path.length - 1) break;
      const nextName = state.types?.[segment];
      if (!nextName) {
        total = null;
        break;
      }
      typeName = nextName;
    }
    totals.push(total);
  }
  return totals;
}
__name(resolveNestedPath, "resolveNestedPath");
function transitionsFromStates(states) {
  const out = [];
  for (let i = 0; i + 1 < states.length; i++) {
    const from = states[i];
    const to = states[i + 1];
    const changes = [];
    for (const [name, offset] of Object.entries(from.fields)) {
      const next = to.fields[name];
      if (next == null) {
        changes.push({
          path: name,
          kind: "REMOVED" /* REMOVED */,
          fromOffset: offset
        });
      } else if (next !== offset) {
        changes.push({
          path: name,
          kind: "MOVED" /* MOVED */,
          fromOffset: offset,
          toOffset: next,
          offsetDelta: next - offset
        });
      }
    }
    for (const [name, offset] of Object.entries(to.fields)) {
      if (from.fields[name] == null) {
        changes.push({ path: name, kind: "ADDED" /* ADDED */, toOffset: offset });
      }
    }
    if (changes.length > 0) {
      changes.sort((a, b) => a.path.localeCompare(b.path));
      out.push({ from: from.from, to: to.from, changes });
    }
  }
  return out;
}
__name(transitionsFromStates, "transitionsFromStates");
function generateIndexPseudocode(typeName, states, fields, range) {
  const out = [];
  out.push(`// ${typeName} evolution across ${states.length} layout state(s)`);
  if (range) {
    const builds = range.builds != null ? `, ${range.builds} builds` : "";
    out.push(`//   range: ${range.from} -> ${range.to}${builds}`);
  } else if (states.length > 0) {
    out.push(`//   ${states[0].from} -> ${states[states.length - 1].from}`);
  }
  const anyVaries = fields.some((path) => {
    const values = states.map((s) => s.fields[path] ?? null);
    return values.some((v) => v !== values[0]);
  });
  if (anyVaries) {
    out.push("");
    out.push(WINVER_MACRO);
  }
  for (const path of fields) {
    const values = states.map((s) => s.fields[path] ?? null);
    if (values.every((v) => v === null)) {
      out.push("");
      out.push(`// ${typeName}.${path}: not present in this range`);
      continue;
    }
    const fnName = `${typeName}_${path}`.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") + "_offset";
    out.push("");
    out.push(`// ${typeName}.${path}`);
    out.push(`size_t ${fnName}(uint32_t buildNumber, uint32_t ubr) {`);
    const runs = [];
    values.forEach((v, i) => {
      const last = runs[runs.length - 1];
      if (last && last.value === v) return;
      runs.push({ lo: i, value: v });
    });
    if (runs.length === 1) {
      const v = runs[0].value;
      out.push(`    return ${v == null ? "SIZE_MAX" : `0x${v.toString(16)}`}; // constant across this range`);
      out.push("}");
      continue;
    }
    let first = true;
    for (let r = runs.length - 1; r >= 0; r--) {
      const run = runs[r];
      const version = parseVersion(states[run.lo].from);
      const cond = version ? winverAtLeast(version) : null;
      const body = run.value == null ? "return SIZE_MAX; // not present" : `return 0x${run.value.toString(16)};`;
      if (cond == null) {
        out.push(`    ${body}`);
        continue;
      }
      out.push(`    ${first ? "if" : "else if"} (${cond}) ${body}`);
      first = false;
    }
    if (!first) out.push(`    else return SIZE_MAX; // before this range`);
    out.push("}");
  }
  return out.join("\n") + "\n";
}
__name(generateIndexPseudocode, "generateIndexPseudocode");

// src/worker.ts
var CORS_ALLOW = /* @__PURE__ */ new Set([
  "https://getrektboy724.github.io",
  // the deployed Pages project is "project-dante-site"; the bare
  // "project-dante.pages.dev" entry was stale and never matched, so the real
  // site origin got no grant (caught by the Postman contract run)
  "https://project-dante-site.pages.dev",
  "https://project-dante.pages.dev",
  "http://localhost:5173",
  "http://localhost:4173"
]);
var IMMUTABLE_CACHE = "public, max-age=86400, stale-while-revalidate=604800";
var VOLATILE_CACHE = "public, max-age=300";
function corsHeaders(origin) {
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    // a JSON POST body is not a CORS-simple request, so the preflight must
    // clear the content type
    "Access-Control-Allow-Headers": "content-type",
    // The allow-origin header depends on the REQUEST's Origin, so responses
    // are not interchangeable across origins. Without this, an edge-cached
    // response produced for one origin is served to another and the
    // legitimate origin silently loses its grant.
    Vary: "Origin"
  };
  if (origin && CORS_ALLOW.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
  }
  return h;
}
__name(corsHeaders, "corsHeaders");
function json(data, status, origin, cache) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": cache,
      ...corsHeaders(origin)
    }
  });
}
__name(json, "json");
function problem(status, title, detail, origin) {
  return new Response(
    JSON.stringify({ type: "about:blank", title, status, detail }),
    {
      status,
      headers: {
        "content-type": "application/problem+json",
        "cache-control": "no-store",
        ...corsHeaders(origin)
      }
    }
  );
}
__name(problem, "problem");
var TIMELINE_SHARDS = 16;
var timelineCache = /* @__PURE__ */ new Map();
function shardOf(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = h * 31 + name.charCodeAt(i) >>> 0;
  return h % TIMELINE_SHARDS;
}
__name(shardOf, "shardOf");
async function loadIndexesFor(env, binary, arch, rootType, fieldSpecs) {
  const out = /* @__PURE__ */ new Map();
  const load = /* @__PURE__ */ __name(async (name) => {
    if (out.has(name)) return out.get(name);
    const idx = await getTimelineIndex(env, binary, arch, name);
    if (idx) out.set(name, idx);
    return idx;
  }, "load");
  const root = await load(rootType);
  if (!root) return out;
  for (const spec of fieldSpecs) {
    const parts = spec.split(".").filter(Boolean);
    const segments = parts[0] === rootType ? parts.slice(1) : parts;
    if (segments.length < 2) continue;
    let current = rootType;
    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i];
      const idx = out.get(current);
      if (!idx) break;
      const nextName = idx.states.map((st) => st.types?.[segment]).find((n) => n != null);
      if (!nextName) break;
      if (!await load(nextName)) break;
      current = nextName;
    }
  }
  return out;
}
__name(loadIndexesFor, "loadIndexesFor");
async function getTimelineIndex(env, binary, arch, typeName) {
  const key = `timelines/${binary}/${arch}/${shardOf(typeName)}.json`;
  let shard = timelineCache.get(key);
  if (shard === void 0) {
    const obj = await env.DUMPS.get(key);
    shard = obj ? (await obj.json()).types : null;
    timelineCache.set(key, shard);
  }
  return shard?.[typeName] ?? null;
}
__name(getTimelineIndex, "getTimelineIndex");
async function getIndex(env) {
  const cached = await env.INDEX.get("index", "json");
  return cached ?? null;
}
__name(getIndex, "getIndex");
var dumpCache = /* @__PURE__ */ new Map();
async function getDump(env, version, arch = "x64", binary = "ntoskrnl.exe") {
  const key = `${binary}/${arch}/${version}`;
  const hit = dumpCache.get(key);
  if (hit) return hit;
  const obj = await env.DUMPS.get(`dumps/${key}.json`);
  if (!obj) return null;
  const bytes = new Uint8Array(await obj.arrayBuffer());
  const ds = new DecompressionStream("deflate");
  void ds;
  const doc = await decodeBundle(bytes);
  dumpCache.set(key, doc);
  return doc;
}
__name(getDump, "getDump");
async function decodeBundle(bytes) {
  if (bytes.length > 0 && bytes[0] === 123) {
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  throw new Error("brotli bundle: the R2 mirror must store the JSON variant for v1 (see docs)");
}
__name(decodeBundle, "decodeBundle");
var MAX_BODY_BYTES = 1e6;
async function runDiff(env, origin, query, cache) {
  const { from, to, types, symbols, fields, rva } = query;
  if (!from || !to) return problem(400, "Bad request", "from and to are required", origin);
  const [da, db] = await Promise.all([getDump(env, from), getDump(env, to)]);
  if (!da) return problem(404, "Not found", `build ${from} not in store`, origin);
  if (!db) return problem(404, "Not found", `build ${to} not in store`, origin);
  if (!types && !symbols && !fields) {
    return problem(400, "Bad request", "give at least one of types, symbols, fields", origin);
  }
  const body = { from, to };
  if (symbols) {
    const changes = diffSymbols(da.symbols, db.symbols, { includeRva: rva, only: symbols });
    body.symbols = {
      counts: countKinds(changes),
      changes,
      pseudocode: generateSymbolPseudocode(from, to, changes)
    };
  }
  if (types) {
    const a = new DumpAdapter(da);
    const b = new DumpAdapter(db);
    body.types = types.map((name) => {
      const ta = a.typeByName(name);
      const tb = b.typeByName(name);
      if (!ta && !tb) return { name, status: "NOT_FOUND", changes: [] };
      if (!ta) return { name, status: "ADDED", changes: [] };
      if (!tb) return { name, status: "REMOVED", changes: [] };
      const changes = diff(ta, tb);
      return {
        name,
        status: changes.length === 0 ? "UNCHANGED" : "CHANGED",
        changes,
        pseudocode: generateDiffPseudocode(
          { fromBuild: from, toBuild: to, typeName: name, fromSize: ta.sizeof, toSize: tb.sizeof },
          changes
        )
      };
    });
  }
  if (fields) {
    const changes = diffFieldPaths(da, db, fields);
    body.fields = changes;
    body.fieldsPseudocode = generateFieldPathPseudocode(from, to, changes);
  }
  return json(body, 200, origin, cache);
}
__name(runDiff, "runDiff");
function namesFrom(value, key) {
  if (value == null) return {};
  if (!Array.isArray(value)) return { error: `${key} must be an array` };
  const out = [];
  for (const item of value) {
    if (typeof item === "string") {
      const v = item.trim();
      if (v) out.push(v);
    } else if (item && typeof item === "object" && typeof item.spec === "string") {
      const extra = Object.keys(item).filter((k) => k !== "spec");
      if (extra.length > 0) {
        return { error: `${key} entries support only "spec"; unknown: ${extra.join(", ")}` };
      }
      const v = item.spec.trim();
      if (v) out.push(v);
    } else {
      return { error: `${key} entries must be strings or {"spec": "..."} objects` };
    }
  }
  return { list: out.length > 0 ? out : void 0 };
}
__name(namesFrom, "namesFrom");
async function handleDiffPost(request, env, origin) {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return problem(413, "Payload too large", `body exceeds ${MAX_BODY_BYTES} bytes`, origin);
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return problem(413, "Payload too large", `body exceeds ${MAX_BODY_BYTES} bytes`, origin);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return problem(400, "Bad request", "body must be JSON", origin);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return problem(400, "Bad request", "body must be a JSON object", origin);
  }
  const input = raw;
  const types = namesFrom(input.types, "types");
  const symbols = namesFrom(input.symbols, "symbols");
  const fields = namesFrom(input.fields, "fields");
  const bad = types.error ?? symbols.error ?? fields.error;
  if (bad) return problem(400, "Bad request", bad, origin);
  return runDiff(
    env,
    origin,
    {
      from: typeof input.from === "string" ? input.from : null,
      to: typeof input.to === "string" ? input.to : null,
      types: types.list ?? null,
      symbols: symbols.list ?? null,
      fields: fields.list ?? null,
      rva: input.rva === true || input.rva === "1"
    },
    "no-store"
  );
}
__name(handleDiffPost, "handleDiffPost");
function listParam(url, key) {
  const raw = url.searchParams.get(key);
  if (!raw) return null;
  const items = raw.split(",").map((v) => v.trim()).filter((v) => v.length > 0);
  return items.length > 0 ? items : null;
}
__name(listParam, "listParam");
function countKinds(changes) {
  const counts = { total: changes.length };
  for (const c of changes) counts[c.kind] = (counts[c.kind] ?? 0) + 1;
  return counts;
}
__name(countKinds, "countKinds");
var worker_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const path = url.pathname;
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...corsHeaders(origin), Vary: "Origin" } });
    }
    if (request.method === "POST" && path === "/diff") {
      return handleDiffPost(request, env, origin);
    }
    if (request.method !== "GET") {
      return problem(
        405,
        "Method not allowed",
        "read-only API; GET everywhere, POST only on /diff (bulk whitelists)",
        origin
      );
    }
    try {
      if (path === "/builds") {
        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);
        return json(idx, 200, origin, VOLATILE_CACHE);
      }
      let m = /^\/builds\/([^/]+)\/types$/.exec(path);
      if (m) {
        const doc = await getDump(env, m[1]);
        if (!doc) return problem(404, "Not found", `build ${m[1]} not in store`, origin);
        return json(
          doc.types.map((t) => ({ name: t.name, kind: t.kind, sizeof: t.sizeof })),
          200,
          origin,
          IMMUTABLE_CACHE
        );
      }
      m = /^\/builds\/([^/]+)\/types\/([^/]+)$/.exec(path);
      if (m) {
        const version = m[1];
        const typeName = decodeURIComponent(m[2]);
        const doc = await getDump(env, version);
        if (!doc) return problem(404, "Not found", `build ${version} not in store`, origin);
        const t = doc.types.find((x) => x.name === typeName);
        if (!t) return problem(404, "Not found", `type ${typeName} not in ${version}`, origin);
        const fields = t.data.map((f) => ({
          ...f,
          type: typeDisplayName(f.id, doc.typeTable)
        }));
        return json(
          { ...t, fields, build: version, buildHash: doc.buildHash },
          200,
          origin,
          IMMUTABLE_CACHE
        );
      }
      m = /^\/types\/([^/]+)\/builds$/.exec(path);
      if (m) {
        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);
        const locations = idx.types[decodeURIComponent(m[1])];
        if (!locations) return problem(404, "Not found", `type ${m[1]} unknown`, origin);
        return json({ name: m[1], locations }, 200, origin, VOLATILE_CACHE);
      }
      if (path === "/timeline") {
        const typeName = url.searchParams.get("type");
        if (!typeName) return problem(400, "Bad request", "type= is required", origin);
        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);
        const published = idx.builds.map((b) => b.buildnumber).sort(compareVersions);
        const requested = listParam(url, "builds");
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const rangeStart = requested ? requested[0] : from;
        const rangeEnd = requested ? requested[requested.length - 1] : to;
        if (!rangeStart || !rangeEnd) {
          return problem(
            400,
            "Bad request",
            "give from= and to=, or builds=v1,v2,\u2026",
            origin
          );
        }
        const entry = idx.builds[0];
        const binary = entry?.binary ?? "ntoskrnl.exe";
        const arch = entry?.arch ?? "x64";
        const index = await getTimelineIndex(env, binary, arch, typeName);
        if (!index) {
          return problem(404, "Not found", `no timeline index for ${typeName}`, origin);
        }
        const states = statesInRange(index, rangeStart, rangeEnd);
        if (states.length === 0) {
          return problem(
            404,
            "Not found",
            `${typeName} has no state in that range`,
            origin
          );
        }
        const requestedFields = listParam(url, "fields");
        const nestedSpecs = (requestedFields ?? []).filter((f) => f.includes("."));
        const plainSpecs = (requestedFields ?? []).filter((f) => !f.includes("."));
        const fields = selectFields(states, plainSpecs.length > 0 ? plainSpecs : null);
        const nestedHistories = [];
        if (nestedSpecs.length > 0) {
          const indexes = await loadIndexesFor(env, binary, arch, typeName, nestedSpecs);
          for (const spec of nestedSpecs) {
            const segments = spec.split(".").filter(Boolean);
            const rootName = segments[0];
            const path2 = rootName === typeName ? segments.slice(1) : segments;
            const totals = resolveNestedPath(indexes, typeName, path2);
            nestedHistories.push({
              path: spec,
              points: states.map((st, i) => ({ build: st.from, offset: totals?.[i] ?? null }))
            });
          }
        }
        return json(
          {
            type: typeName,
            from: rangeStart,
            to: rangeEnd,
            builds: published.filter(
              (v) => compareVersions(v, rangeStart) >= 0 && compareVersions(v, rangeEnd) <= 0
            ),
            states: states.map((st) => ({
              from: st.from,
              sizeof: st.sizeof,
              fields: Object.fromEntries(
                fields.filter((f) => st.fields[f] != null).map((f) => [f, st.fields[f]])
              )
            })),
            fieldHistories: [
              ...fields.map((path2) => ({
                path: path2,
                points: states.map((st) => ({ build: st.from, offset: st.fields[path2] ?? null }))
              })),
              ...nestedHistories
            ],
            // the same pairwise table the diff view shows, derived from states
            transitions: transitionsFromStates(states),
            pseudocode: generateIndexPseudocode(
              typeName,
              // nested values are folded into the root states so one generator
              // covers both shapes
              states.map((st, i) => ({
                ...st,
                fields: {
                  ...st.fields,
                  ...Object.fromEntries(
                    nestedHistories.filter((h) => h.points[i]?.offset != null).map((h) => [h.path, h.points[i].offset])
                  )
                }
              })),
              [...fields, ...nestedSpecs],
              {
                from: rangeStart,
                to: rangeEnd,
                builds: published.filter(
                  (v) => compareVersions(v, rangeStart) >= 0 && compareVersions(v, rangeEnd) <= 0
                ).length
              }
            )
          },
          200,
          origin,
          VOLATILE_CACHE
        );
      }
      if (path === "/diff") {
        const query = {
          from: url.searchParams.get("from"),
          to: url.searchParams.get("to"),
          types: listParam(url, "types"),
          symbols: listParam(url, "symbols"),
          fields: listParam(url, "fields"),
          rva: url.searchParams.get("rva") === "1"
        };
        return runDiff(env, origin, query, VOLATILE_CACHE);
      }
      if (path === "/symbols/diff") {
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        if (!from || !to) return problem(400, "Bad request", "from= and to= are required", origin);
        const [da, db] = await Promise.all([getDump(env, from), getDump(env, to)]);
        if (!da) return problem(404, "Not found", `build ${from} not in store`, origin);
        if (!db) return problem(404, "Not found", `build ${to} not in store`, origin);
        const only = listParam(url, "symbols");
        const changes = diffSymbols(da.symbols, db.symbols, {
          includeRva: url.searchParams.get("rva") === "1",
          only: only ?? void 0
        });
        return json(
          { from, to, counts: countKinds(changes), changes },
          200,
          origin,
          VOLATILE_CACHE
        );
      }
      if (path === "/symbols") {
        const q = url.searchParams.get("q") ?? "";
        const build = url.searchParams.get("build");
        if (!build) return problem(400, "Bad request", "build= is required", origin);
        const doc = await getDump(env, build);
        if (!doc) return problem(404, "Not found", `build ${build} not in store`, origin);
        const needle = q.toLowerCase();
        const hits = doc.symbols.filter((s) => s.name.toLowerCase().includes(needle)).slice(0, 200);
        return json(hits, 200, origin, VOLATILE_CACHE);
      }
      return problem(404, "Not found", `no route for ${path}`, origin);
    } catch (e) {
      return problem(500, "Internal", e.message, origin);
    }
  }
};

// ../node_modules/.pnpm/wrangler@4.169.1_@cloudflare+workers-types@4.20260702.1_@types+node@26.6.11_vitest@3.2._41c09b704c0dc35a9ff6adbec0e9394e/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../node_modules/.pnpm/wrangler@4.169.1_@cloudflare+workers-types@4.20260702.1_@types+node@26.6.11_vitest@3.2._41c09b704c0dc35a9ff6adbec0e9394e/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-7lip24/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../node_modules/.pnpm/wrangler@4.169.1_@cloudflare+workers-types@4.20260702.1_@types+node@26.6.11_vitest@3.2._41c09b704c0dc35a9ff6adbec0e9394e/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch2, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch: dispatch2,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch2, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch2, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch2, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-7lip24/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=worker.js.map
