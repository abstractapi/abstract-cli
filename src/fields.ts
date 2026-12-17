/**
 * `--fields`: the parts of each answer the user asks for. The rules are the APIs' own `fields`
 * parameter, so an answer the API cut and an answer the CLI cut are the same: a path is a
 * top-level name (`email_quality`) or a dot path (`location.city`); names are trimmed and matched
 * in lower case; the item's identity fields are always kept; the answer's nesting and key order
 * are kept; a value asked for that is null stays null; a path the answer does not have is left
 * out, with no error; a block asked for whole wins over a path inside it.
 */

/** The paths a `--fields` value asks for, normalized and without repeats. Empty when it names none. */
export function parseFields(raw: string): string[] {
  const paths = new Set<string>();
  for (const name of raw.split(",")) {
    const path = name
      .trim()
      .toLowerCase()
      .split(".")
      .map((part) => part.trim())
      .join(".");
    if (path) paths.add(path);
  }
  return [...paths];
}

/** A leaf of the tree of paths: the whole value at this name. */
const WHOLE = true;
type Tree = { [name: string]: Tree | typeof WHOLE };

/** A tree with no prototype, so a path such as `constructor` or `__proto__` is only a name. */
function newTree(): Tree {
  return Object.create(null) as Tree;
}

/** The part of `answer` that `paths` ask for, plus the `always` names, in `answer`'s shape and key order. */
export function pickFields(
  answer: Record<string, unknown>,
  paths: readonly string[],
  always: readonly string[] = [],
): Record<string, unknown> {
  const tree = newTree();
  for (const path of paths) {
    const parts = path.split(".");
    const leaf = parts.pop()!;
    let node: Tree | undefined = tree;
    for (const name of parts) {
      const child: Tree | typeof WHOLE = (node[name] ??= newTree());
      // A block that holds this path is already asked for whole.
      if (child === WHOLE) {
        node = undefined;
        break;
      }
      node = child;
    }
    if (node) node[leaf] = WHOLE;
  }
  for (const name of always) tree[name.toLowerCase()] = WHOLE;
  return pick(answer, tree);
}

function pick(value: Record<string, unknown>, tree: Tree): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    // No product answers it; assigning it would set the result's prototype instead.
    if (key === "__proto__") continue;
    const wanted = tree[key.toLowerCase()];
    if (wanted === undefined) continue;
    if (wanted === WHOLE) picked[key] = item;
    // A path into a block that is null: the value asked for is null.
    else if (item === null) picked[key] = null;
    else if (typeof item === "object" && !Array.isArray(item)) {
      const inner = pick(item as Record<string, unknown>, wanted);
      if (Object.keys(inner).length > 0) picked[key] = inner;
    }
  }
  return picked;
}
