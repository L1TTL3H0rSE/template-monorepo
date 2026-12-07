export type CharacterStatus = "draft" | "published" | "archived";

export interface CharacterCardData {
  id: string;
  name: string;
  status: CharacterStatus;
}

export interface CharacterProfileData extends CharacterCardData {
  createdAt: Date;
}

export type RemovalState = { pending: true } | { error: string };
