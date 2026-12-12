import { HtmlBasePlugin } from "@11ty/eleventy";

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(HtmlBasePlugin);
  eleventyConfig.addPassthroughCopy("style.css");
  eleventyConfig.addPassthroughCopy("theme.js");
  eleventyConfig.addPassthroughCopy("ProjectCard.js");
  eleventyConfig.addPassthroughCopy("media");
  eleventyConfig.ignores.add("README.md");
  eleventyConfig.addCollection("projects", (api) =>
    api.getFilteredByGlob("projects/*.md").sort((a, b) => a.data.order - b.data.order),
  );
}
