// Fehler mit Text für den Nutzer. Alles andere meldet der Prozess nur allgemein, damit keine Inhalte oder Nummern nach außen kommen.
export class WaError extends Error { constructor(public status: number, msg: string) { super(msg); } }
