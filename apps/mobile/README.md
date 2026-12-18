# budgetHub Family — React Native production starter assets

Brand direction: friendly, trustworthy family finance; bilingual Indonesian/English.
Palette: primary #104B91, secondary #2695E8, success #43BD62, accent #FFBD35, surface #EAF2FC.

## Included
- SVG horizontal/wordmark and symbol logos
- 1024px app icon PNG, 512px adaptive foreground PNG, 192px favicon PNG
- SVG splash screens (light and dark)
- 12 outline feature icons in SVG
- TypeScript theme tokens, bilingual strings, reusable React Native starter components

## Suggested project layout
```text
budgetHub-Family/
├── assets/
│   ├── brand/          # logos and app icons
│   ├── icons/          # feature icons (SVG)
│   ├── illustrations/  # add approved family/finance illustrations here
│   ├── splash/         # light/dark splash SVG
│   └── fonts/          # place licensed Inter font files here
├── src/
│   ├── components/     # BrandLogo, ScreenContainer
│   ├── i18n/           # bilingual strings
│   └── theme/          # colors and typography
└── README.md
```

## React Native setup notes
1. Install `react-native-svg` to render SVG assets: `npm install react-native-svg`.
2. For SVG-to-component imports, configure `react-native-svg-transformer` and Metro, or convert SVGs to PNG at build time.
3. Copy licensed Inter font files into `assets/fonts/`, link them using your RN workflow, then use the family names in `typography.ts`.
4. For splash screens, use `react-native-bootsplash` (recommended) and generate native resources from the supplied logo/splash artwork. SVG is a source master; native launch screens generally use generated PNG assets.
5. Use `app-icon-1024.png` as the master icon source. Generate platform-specific Android mipmaps and iOS AppIcon catalog from it before release.
6. Check safe areas and adaptive icon foreground/background separately on real devices.

## Important
The family illustration shown in the concept board is a visual direction reference, not included as a production vector asset. The provided SVG logos and icons are clean editable source files. Review logo clear space, minimum size and contrast before release.
