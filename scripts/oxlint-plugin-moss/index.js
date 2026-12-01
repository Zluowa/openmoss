// FILE: index.js
// Purpose: Moss's own oxlint rules.
// Layer: Lint plugin (loaded through `jsPlugins` in .oxlintrc.json)

const MESSAGE =
  "Untranslated copy. Wrap JSX text in <T>, props in gt(), and strings outside React in m(msg()). See docs/i18n.md.";

// Props and object keys whose string values users read.
const COPY_NAMES = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "caption",
  "children",
  "description",
  "detail",
  "emptyState",
  "error",
  "heading",
  "headline",
  "hint",
  "label",
  "message",
  "notice",
  "placeholder",
  "subtitle",
  "summary",
  "text",
  "title",
  "tooltip",
]);
const COPY_NAME_SUFFIX =
  /(?:Label|Title|Tooltip|Description|Placeholder|Hint|Heading|Message|Reason|Text)$/u;
const COPY_ATTRIBUTES = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "placeholder",
  "title",
]);
// Calls whose leading arguments are read or heard: announcements and native dialogs.
const COPY_CALLS = new Map([
  ["announce", 1],
  ["confirm", 1],
  ["alert", 2],
  ["prompt", 2],
]);
// Setters and reporters whose every string argument ends up on screen.
const COPY_CALL_NAME =
  /^(?:set\w*(?:Error|Message|Notice|Status|Label|Title|Hint)|(?:report|show)\w*(?:Failure|Error|Notice)|on(?:Error|Failure))$/u;
// Error payloads are data for logs and callers; the screen translates at the call site.
const ERROR_CLASS_NAME = /(?:Error|Refusal|Failure|Exception|Defect)$/u;
// Text inside these renders code, a keybinding, or is already translated.
const NON_COPY_ELEMENTS = new Set([
  "T",
  "Var",
  "Num",
  "Currency",
  "DateTime",
  "RelativeTime",
  "code",
  "kbd",
  "pre",
  "samp",
  "script",
  "style",
  "Kbd",
  "KbdGroup",
  "Keycap",
]);
// Key names that are also common words: exempt only as the whole text.
const WHOLE_TEXT_NAMES = new Set([
  "Delete",
  "Down",
  "End",
  "Enter",
  "Home",
  "Left",
  "Option",
  "Right",
  "Space",
  "Tab",
  "Up",
  "Win32",
  "MacIntel",
]);
// Names shown as-is in every language. Removed from the text before looking for words.
const PROPER_NOUNS = [
  "Moss",
  "Moss Cloud",
  "GitHub",
  "GitLab",
  "Codex",
  "Claude",
  "Claude Code",
  "Cursor",
  "Gemini",
  "OpenCode",
  "Antigravity",
  "OpenAI",
  "OpenRouter",
  "Anthropic",
  "macOS",
  "Windows",
  "Linux",
  "iOS",
  "Android",
  "Finder",
  "Chrome",
  "Edge",
  "Firefox",
  "Safari",
  "Bash",
  "Go",
  "JavaScript",
  "Markdown",
  "Mermaid",
  "PowerShell",
  "Python",
  "Rust",
  "TypeScript",
  "Alt",
  "Backspace",
  "Cmd",
  "Ctrl",
  "Esc",
  "Shift",
  "PageUp",
  "PageDown",
];

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const PROPER_NOUN_PATTERN = new RegExp(
  `(?<![\\p{L}\\d])(?:${PROPER_NOUNS.toSorted((left, right) => right.length - left.length)
    .map(escapeRegExp)
    .join("|")})(?![\\p{L}\\d])`,
  "gu",
);
const HAS_WORD = /\p{L}\p{L}/u;
const HAS_HAN = /\p{Script=Han}/u;
const URL_OR_PATH = /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|data:|\/|\.\.?\/|~\/|#)/u;
// One lowercase token is an id, key, command, or icon name, not a sentence.
const CODE_TOKEN = /^[a-z0-9@$_.:/=-][^\s]*$/u;
// One all-caps token is an acronym or format name: HEX, PDF, SSH, JSON.
const ACRONYM = /^[\p{Lu}\d][\p{Lu}\d+#.]*$/u;
// One token with a capital after a lowercase letter is an identifier or brand: PageUp, OpenAI.
const CAMEL_TOKEN = /^[\p{L}\d.]*\p{Ll}\p{Lu}[\p{L}\d.]*$/u;
const TEMPLATE_PLACEHOLDER = /\{\{[^}]*\}\}/gu;
const CLASS_CHARACTER = /[-:/[\]]/u;
// A Tailwind class list: lowercase tokens with utility punctuation, as in cva variant maps.
const isClassList = (text) =>
  !/\p{Lu}/u.test(text) && text.split(" ").every((token) => CLASS_CHARACTER.test(token));
const normalize = (raw) => raw.replace(/\s+/gu, " ").trim();

const isCopy = (raw) => {
  const text = normalize(raw);
  if (HAS_HAN.test(text)) return true;
  if (!HAS_WORD.test(text) || URL_OR_PATH.test(text) || CODE_TOKEN.test(text)) return false;
  if (text === "OK") return true;
  if (WHOLE_TEXT_NAMES.has(text) || ACRONYM.test(text) || CAMEL_TOKEN.test(text)) return false;
  if (isClassList(text)) return false;
  return HAS_WORD.test(text.replace(TEMPLATE_PLACEHOLDER, " ").replace(PROPER_NOUN_PATTERN, " "));
};

const WRAPPERS = new Set([
  "ChainExpression",
  "ParenthesizedExpression",
  "TSNonNullExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);
const unwrap = (node) => {
  let current = node;
  while (current && WRAPPERS.has(current.type)) current = current.expression;
  return current && typeof current.type === "string" ? current : undefined;
};
const propertyName = (node) => {
  if (!node) return undefined;
  if (node.type === "Identifier" || node.type === "PrivateIdentifier") return node.name;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return undefined;
};

const leafText = (leaf) =>
  leaf.type === "Literal"
    ? String(leaf.value)
    : leaf.type === "TemplateLiteral"
      ? leaf.quasis.map((quasi) => quasi.value.cooked ?? "").join(" ")
      : "";
// Returned strings are often CSS, commands, or class lists; sentences start with a capital.
const hasCapitalizedWord = (text) =>
  /(?:^|\s)\p{Lu}\p{Ll}/u.test(text.trim()) || HAS_HAN.test(text);

// An Error's `get message()` text is for logs, not the screen.
const isErrorMessageGetter = (node) => {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "MethodDefinition") {
      return current.kind === "get" && propertyName(current.key) === "message";
    }
  }
  return false;
};
const isLiteralUnion = (type) =>
  type.type === "TSLiteralType" ||
  (type.type === "TSUnionType" &&
    type.types.every(
      (member) =>
        member.type === "TSLiteralType" ||
        member.type === "TSNullKeyword" ||
        member.type === "TSUndefinedKeyword",
    ));
const enclosingFunction = (node) => {
  for (let current = node.parent; current; current = current.parent) {
    if (
      current.type === "FunctionDeclaration" ||
      current.type === "FunctionExpression" ||
      current.type === "ArrowFunctionExpression"
    ) {
      return current;
    }
  }
  return undefined;
};
const isCopyName = (name) => COPY_NAMES.has(name) || COPY_NAME_SUFFIX.test(name);
const calleeName = (callee) => {
  const node = unwrap(callee);
  if (!node) return undefined;
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression") return propertyName(node.property);
  return undefined;
};
const elementName = (node) => {
  const name = node.openingElement.name;
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") return name.property.name;
  return undefined;
};
const nonCopyAncestors = (node) => {
  const names = new Set();
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "JSXElement") {
      const name = elementName(current);
      if (name !== undefined && NON_COPY_ELEMENTS.has(name)) names.add(name);
    }
  }
  return names;
};
// Inside only <code>, a plain sentence is copy: capitalized words, no code punctuation.
const isPlainSentenceInCode = (ancestors, raw) => {
  const text = normalize(raw);
  return (
    ancestors.size === 1 &&
    ancestors.has("code") &&
    /^\p{Lu}[\p{L}\d ,.'!?]*$/u.test(text) &&
    text.includes(" ") &&
    isCopy(text)
  );
};

/** String and template literals an expression can evaluate to, through ternaries and fallbacks. */
const literalLeaves = (expression) => {
  const value = unwrap(expression);
  if (!value) return [];
  switch (value.type) {
    case "Literal":
      return typeof value.value === "string" && isCopy(value.value) ? [value] : [];
    case "TemplateLiteral":
      return isCopy(value.quasis.map((quasi) => quasi.value.cooked ?? "").join(" ")) ? [value] : [];
    case "ConditionalExpression":
      return [...literalLeaves(value.consequent), ...literalLeaves(value.alternate)];
    case "LogicalExpression":
      return value.operator === "&&"
        ? literalLeaves(value.right)
        : [...literalLeaves(value.left), ...literalLeaves(value.right)];
    default:
      return [];
  }
};

const isErrorPayload = (object) => {
  const owner = object.parent;
  return (
    owner?.type === "NewExpression" &&
    object === owner.arguments[0] &&
    ERROR_CLASS_NAME.test(calleeName(owner.callee) ?? "")
  );
};

// Tests assert on the English source; fixtures and harnesses are not screens.
const TEST_FILE = /(?:\.(?:test|browser)\.tsx?|[\\/]test[\\/].*)$/u;

const noUntranslatedCopy = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Flag user-facing text that is not wrapped for translation: JSX text, copy props, and copy keys.",
    },
  },
  create(context) {
    if (TEST_FILE.test(context.filename)) return {};
    const report = (node) => context.report({ node, message: MESSAGE });
    const reportLeaves = (expression) => {
      for (const leaf of literalLeaves(expression)) report(leaf);
    };
    // Type aliases in this file that are unions of literals: returning a member is not copy.
    const literalUnionAliases = new Set();
    return {
      Program(node) {
        for (const statement of node.body) {
          const declaration =
            statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
          if (
            declaration?.type === "TSTypeAliasDeclaration" &&
            isLiteralUnion(declaration.typeAnnotation)
          ) {
            literalUnionAliases.add(declaration.id.name);
          }
        }
      },
      JSXText(node) {
        const ancestors = nonCopyAncestors(node);
        if (
          ancestors.size === 0 ? isCopy(node.value) : isPlainSentenceInCode(ancestors, node.value)
        ) {
          report(node);
        }
      },
      JSXExpressionContainer(node) {
        const parent = node.parent;
        if (parent?.type !== "JSXElement" && parent?.type !== "JSXFragment") return;
        if (nonCopyAncestors(node).size > 0) return;
        reportLeaves(node.expression);
      },
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || !isCopyName(node.name.name)) return;
        const value = node.value;
        if (value?.type === "Literal") reportLeaves(value);
        else if (value?.type === "JSXExpressionContainer") reportLeaves(value.expression);
      },
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (name === undefined) return;
        if (name === "setAttribute") {
          const attribute = unwrap(node.arguments[0]);
          if (
            attribute?.type === "Literal" &&
            typeof attribute.value === "string" &&
            COPY_ATTRIBUTES.has(attribute.value)
          ) {
            reportLeaves(node.arguments[1]);
          }
          return;
        }
        const copyArguments =
          COPY_CALLS.get(name) ?? (COPY_CALL_NAME.test(name) ? node.arguments.length : 0);
        for (const argument of node.arguments.slice(0, copyArguments)) reportLeaves(argument);
      },
      // Label helpers: a function returning a sentence returns copy.
      ReturnStatement(node) {
        if (isErrorMessageGetter(node)) return;
        const returnType = enclosingFunction(node)?.returnType?.typeAnnotation;
        if (
          returnType !== undefined &&
          (isLiteralUnion(returnType) ||
            (returnType.type === "TSTypeReference" &&
              returnType.typeName.type === "Identifier" &&
              literalUnionAliases.has(returnType.typeName.name)))
        ) {
          return;
        }
        for (const leaf of literalLeaves(node.argument)) {
          if (hasCapitalizedWord(leafText(leaf))) report(leaf);
        }
      },
      Property(node) {
        if (node.parent?.type !== "ObjectExpression" || node.computed) return;
        const name = propertyName(node.key);
        if (name === undefined || !isCopyName(name)) return;
        if (isErrorPayload(node.parent)) return;
        reportLeaves(node.value);
      },
      // Defaults such as `emptyLabel = "No results"` are copy.
      AssignmentPattern(node) {
        if (node.left.type === "Identifier" && isCopyName(node.left.name)) reportLeaves(node.right);
      },
    };
  },
};

export default {
  meta: { name: "moss" },
  rules: { "no-untranslated-copy": noUntranslatedCopy },
};
