import { type Theme, useData } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";
import { watchPostEffect } from "vue";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./custom.css";

export default {
	extends: DefaultTheme,
	setup() {
		// VitePress marks the main area on guides, but not on the first page or "Page not found".
		const { page } = useData();
		watchPostEffect(() => {
			const content = page.value && document.getElementById("VPContent");
			if (content) content.role = content.querySelector("main") ? null : "main";
		});
	},
} satisfies Theme;
