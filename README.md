# Dinner Planner

A phone-first weekly dinner planner. Tap one button for the week's dinners, recipes and a shopping list for the shop you pick.
Rate what you cooked and it plans around your tastes. Photos for new recipes are found automatically.

- Runs entirely in the browser. Recipes, ratings and photos are stored on the phone.
- Uses your own Anthropic API key, pasted once in the Me tab and kept on that phone only.
  Set a monthly spend limit on the key in the Anthropic console.
- Installable: open the site in Chrome, then Add to Home screen.

## Updating
Edit `index.html` (or `shim.js`), bump `CACHE` in `sw.js`, commit and push. GitHub Pages republishes in a minute or two.

## Notes
- `seed.json` and `photos/` are the starting recipes. They are only used the first time the app opens on a phone.
- Photos are from Unsplash, free to use under the Unsplash licence.
