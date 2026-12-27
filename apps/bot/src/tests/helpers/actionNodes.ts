export interface ActionNode {
  type?: number;
  custom_id?: string;
  url?: string;
  label?: string;
  description?: string;
  content?: string;
  components?: ActionNode[];
  groups?: ActionNode[];
  items?: ActionNode[];
}

const OVERFLOW_MENU = 25;

export const flatten = (nodes: ActionNode[]): ActionNode[] => nodes.flatMap((node) => [
  node, ...flatten([...(node.components ?? []), ...(node.groups ?? []), ...(node.items ?? [])]),
]);

/** Tous les composants d'un message, tels qu'envoyés à Discord. */
export const nodesOf = (payload: unknown): ActionNode[] =>
  flatten((JSON.parse(JSON.stringify(payload)) as { components: ActionNode[] }).components);

const idsOf = (nodes: ActionNode[]) => nodes.flatMap((node) => node.custom_id?.split(':')[1] ?? []);

/** Boutons visibles d'un côté, contenu du menu par groupe de l'autre. */
export function actionsOf(payload: unknown) {
  const nodes = nodesOf(payload);
  const groups = nodes.filter((node) => node.type === OVERFLOW_MENU).flatMap((menu) => menu.groups ?? []);
  const inMenu = new Set(idsOf(flatten(groups)));
  return {
    buttons: idsOf(nodes).filter((id) => !inMenu.has(id)),
    menu: groups.map((group) => ({ label: group.label, actions: idsOf(group.components ?? []) })),
    staffItems: groups.at(-1)?.components ?? [],
  };
}
