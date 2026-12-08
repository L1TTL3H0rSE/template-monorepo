type ControlValue = string | number | boolean;
type SemanticEditor =
  | { kind: "date" | "color" }
  | { kind: "range"; minimum: number; maximum: number; step?: number }
  | { kind: "token"; options: string[] };

export interface ComponentContract {
  example?: {
    props?: Record<string, ControlValue>;
    slots?: Record<string, string>;
  };
  matrix?: {
    mode?: "shared" | "isolated";
    axes?: string[];
    excluded?: { match: Record<string, ControlValue>; reason: string }[];
  };
  modifiers?: Record<string, ControlValue[]>;
  editors?: Record<string, SemanticEditor>;
  bindings?: {
    props?: Record<string, readonly ("search" | "complete" | "reject")[]>;
    slots?: Record<string, "search">;
  };
  slots?: Record<string, string>;
  tokens?: string[];
  behavior?: string;
}
