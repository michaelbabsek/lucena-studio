import type { Collection } from "@/lib/api";
import { languages } from "@/lib/i18n";

/** The folder keeps the name of the language in which it was made. */
const isTraining = (name: string) => Object.values(languages).some((texts) => texts["play.folder"]?.toLowerCase() === name.trim().toLowerCase());

/** Where a new game goes: training games into their folder, others into the first of the other folders. Never into supplied samples. */
export const folderFor = (collections: Collection[], training: boolean) => collections.find((c) => !c.sample && isTraining(c.name) === training)?.id;
