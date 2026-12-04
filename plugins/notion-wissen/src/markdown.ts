/** Turn Notion-flavored Markdown into plain Markdown for a model: keep the
 * wording, headings, lists, tables and emphasis; drop colours, layout tags and
 * links between Notion pages. Unknown markup passes through unchanged. */
export function fuerModell(markdown: string): string {
	let text = markdown;
	// Inline colour: nested spans unwrap from the inside out.
	for (let previous = ""; previous !== text;) {
		previous = text;
		text = text.replace(/<span\b[^>]*>([^<]*(?:<(?!\/?span\b)[^<]*)*)<\/span>/g, "$1");
	}
	text = text
		// Underline marks what matters for the Klausur, like bold.
		.replace(/<\/?(?:b|strong|u)>/g, "**")
		.replace(/<\/?(?:i|em)>/g, "*")
		.replace(/<image\b[^>]*>\s*([^<]*?)\s*<\/image>/g, (_tag, caption: string) => (caption ? `[Bild: ${caption}]` : ""))
		.replace(/<image\b[^>]*\/>/g, "")
		.replace(/<mention\b[^>]*>([^<]*)<\/mention>/g, "$1")
		.replace(/^[ \t]*<(?:database|page|empty-block)\b[^>]*>(?:\s*<\/(?:database|page)>)?[ \t]*$/gm, "")
		.replace(/^[ \t]*<\/?(?:quote|callout|toggle|details|columns|column)\b[^>]*>[ \t]*$/gm, "")
		.replace(/<\/?summary>/g, "")
		.replace(/[ \t]*\{color="[^"]*"\}/g, "")
		// A link to another Notion page keeps its words only.
		.replace(/\[([^\]]*)\]\(https:\/\/(?:app\.notion\.com|www\.notion\.so|notion\.so)\/[^)\s]*\)/g, "$1");
	// Adjacent emphasis left over from unwrapped links reads as one run.
	for (let previous = ""; previous !== text;) {
		previous = text;
		text = text.replace(/\*\*\*\*/g, "").replace(/\*\*([ \t]+)\*\*/g, "$1");
	}
	return text.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}
