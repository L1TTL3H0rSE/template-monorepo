export interface Navigation {
  brand: { to: string; label: string };
  links: { to: string; label: string }[];
  footer: string;
}
