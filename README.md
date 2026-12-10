# JupyterLab Plugin Playground

[![Github Actions Status](https://github.com/jupyterlab/plugin-playground/actions/workflows/build.yml/badge.svg)](https://github.com/jupyterlab/plugin-playground/actions/workflows/build.yml)
[![version on npm](https://img.shields.io/npm/v/@jupyterlab/plugin-playground.svg)](https://www.npmjs.com/package/@jupyterlab/plugin-playground)
[![version on PyPI](https://img.shields.io/pypi/v/jupyterlab-plugin-playground.svg)](https://pypi.org/project/jupyterlab-plugin-playground/)
[![version on conda-forge](https://img.shields.io/conda/vn/conda-forge/jupyterlab-plugin-playground.svg)](https://anaconda.org/conda-forge/jupyterlab-plugin-playground)

| Try in your browser   | Lab                                                                                                                                                       | Notebook v7                                                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Binder (Powerful)     | [![Binder](https://mybinder.org/badge_logo.svg)](https://mybinder.org/v2/gh/jupyterlab/plugin-playground/binder-stable?urlpath=lab)                       | [![Binder Notebook v7](https://mybinder.org/badge_logo.svg)](https://mybinder.org/v2/gh/jupyterlab/plugin-playground/binder-stable?urlpath=tree)                       |
| JupyterLite (Instant) | [![JupyterLite](https://jupyterlite.rtfd.io/en/latest/_static/badge-launch.svg)](https://jupyterlab-plugin-playground.readthedocs.io/en/latest/lite/lab/) | [![JupyterLite Notebook v7](https://jupyterlite.rtfd.io/en/latest/_static/badge-launch.svg)](https://jupyterlab-plugin-playground.readthedocs.io/en/latest/lite/tree/) |

<!-- Binder links above are intentionally pointed at the `binder-stable` branch with pinned Binder dependencies; update that branch only after validating Binder builds. -->

A JupyterLab extension to write and load simple JupyterLab plugins inside JupyterLab.

## Install

This extension requires JupyterLab 4. Install this extension with pip:

```bash
pip install jupyterlab-plugin-playground
```

## How to use the Plugin Playground

### Feature Highlights

Plugin Playground is built to keep the full plugin prototyping workflow inside JupyterLab. In the editor toolbar, you can load the active file as an extension, export the current plugin folder as a starter extension archive, copy a shareable plugin link, and enable per-file `Run on save` for faster iteration while editing.

![Plugin Playground editor toolbar actions](docs/images/readme/editor-toolbar-actions.png)
![Export format dropdown in editor toolbar](docs/images/readme/editor-toolbar-export-dropdown.png)
![Share target dropdown in editor toolbar](docs/images/readme/editor-toolbar-share-dropdown.png)

The right sidebar includes a single Plugin Playground panel with three collapsible sections. In **Extension Points**, the `Tokens` tab helps you discover available token strings and insert import/dependency updates, the `Commands` tab lets you search command IDs, inspect argument docs, and insert execution snippets (either directly or through AI-assisted prompt mode), and the `Packages` tab surfaces package docs plus npm and repository links for known modules.

![Extension Points token discovery and insertion actions](docs/images/readme/extension-points-tokens.png)
![Extension Points command discovery and insertion actions](docs/images/readme/extension-points-commands.png)
![Packages reference tab in Extension Points](docs/images/readme/packages-reference.png)

The **Extension Examples** section lists discovered examples from `extension-examples/` and lets you open source entrypoints and README files directly. This keeps reference implementations close while you prototype.

![Extension Examples section with code and README actions](docs/images/readme/extension-examples.png)

The **Currently Loaded Plugins** section lists plugins loaded by Plugin Playground in the current session, shows each plugin's source path, and lets you deactivate a selected plugin without clearing the rest of the session.

Command completion is also included for `app.commands.execute(...)` / `commands.execute(...)` in JavaScript and TypeScript editors, and Notebook v7 integrates `Start from File`, `Build with AI`, and `Take the Tour` into New-file flows so you can create starter plugin files from the tree interface.

The Launcher `Plugin Playground` section includes `Start from File`, `Build with AI`, and `Take the Tour` so first-time users can pick a guided flow quickly.

![Plugin Playground launcher tiles](docs/images/readme/launcher-plugin-playground-tile.png)

To regenerate the screenshots used in this README:

```bash
jlpm docs:screenshots
```

### Quick Start

1. Optional first-time walkthrough: run `Take the Tour` from the Launcher or Command Palette.
2. Create a file with `Start from File` (Command Palette or Notebook v7 New menu).
3. Paste plugin code into the active editor.
4. Run `Load Current File As Extension` from the editor toolbar or Command Palette.
5. Use the `Run on save` icon button for fast iteration on one file.
6. Use the sidebar to discover tokens, commands, packages, extension examples, and currently loaded playground plugins.

For extension examples availability:

- For source checkouts: run `git submodule update --init --recursive`.
- PyPI installs: bundled examples are copied into `extension-examples/` automatically when the server extension starts.

When reloading a plugin with the same `id`, Plugin Playground attempts to deactivate and deregister the previous plugin before loading the new one. Defining `deactivate()` is still recommended for clean reruns.

As an example, open the text editor by creating a new text file and paste this small JupyterLab plugin into it. This plugin creates a simple command `My Super Cool Toggle` in the command palette that can be toggled on and off.

```typescript
import { ICommandPalette } from '@jupyterlab/apputils';

const plugin = {
  id: 'my-super-cool-toggle:plugin',
  autoStart: true, // Activate this plugin immediately
  requires: [ICommandPalette],
  activate: function (app, palette) {
    let commandID = 'my-super-cool-toggle:toggle';
    let toggle = true; // The current toggle state
    app.commands.addCommand(commandID, {
      label: 'My Super Cool Toggle',
      isToggled: function () {
        return toggle;
      },
      execute: function () {
        // Toggle the state
        toggle = !toggle;
      }
    });

    palette.addItem({
      command: commandID,
      // Sort to the top for convenience
      category: 'AAA'
    });
  }
};

export default plugin;
```

While in the text editor, load this plugin in JupyterLab by invoking the Command Palette and executing `Load Current File As Extension`. Invoke the Command Palette again and you will see a new command "My Super Cool Toggle". Executing this new command will toggle the checkbox next to the command.

As another more advanced example, we load the [bqplot](https://bqplot.readthedocs.io) Jupyter Widget library from the cloud using RequireJS. This assumes you have the [ipywidgets JupyterLab extension](https://ipywidgets.readthedocs.io/en/stable/user_install.html#installing-in-jupyterlab) installed.

```typescript
// IJupyterWidgetRegistry token is provided with Plugin Playground
import { IJupyterWidgetRegistry } from '@jupyter-widgets/base';
// Use RequireJS to load the AMD module. '@*' selects the latest version
// and `/dist/index.js` loads the corresponding module containing bqplot
// from the CDN configured in Settings (`requirejsCDN`).
import bqplot from 'bqplot@*/dist/index';

const plugin = {
  id: 'mydynamicwidget',
  autoStart: true,
  requires: [IJupyterWidgetRegistry],
  activate: function (app, widgets: IJupyterWidgetRegistry) {
    widgets.registerWidget({
      name: 'bqplot',
      version: bqplot.version,
      exports: bqplot
    });
  }
};
export default plugin;
```

There are a few differences in how to write plugins in Plugin Playground compared to writing a full JupyterLab extension:

- The playground is more forgiving: you can use JavaScript-like code rather than strictly typed TypeScript and it will still compile.
- You can load a plugin with a given `id` more than once during iteration. Plugin Playground attempts to deactivate and deregister the previous version before registering the new one. Defining `deactivate()` in your plugin is still recommended for predictable cleanup between reloads.
- To load code from an external package, RequireJS is used (hidden behind ES module-compatible import syntax), so import statements may need explicit version or file paths.
  - In addition to JupyterLab and Lumino packages, only AMD modules can be imported; ES modules and modules compiled for Webpack/Node are not supported directly and can fail with `Uncaught SyntaxError: Unexpected token 'export'`.
- The playground can import relative files (`.ts`, `.tsx`, `.js`, and `.css`), load SVG as strings, and load settings schema from `package.json` (`jupyterlab.schemaDir`) with `plugin.json` fallback for single-plugin prototyping.
- For multi-file prototypes, create a package root with `package.json` before adding files under `src/`, `schema/`, or `style/`. This lets `Share Package` and extension export find the whole plugin folder reliably.
- Playground prototypes cannot replace existing JupyterLab commands by reusing their command IDs. Register your own command ID and add it to the relevant menu, toolbar, launcher, palette, or cell toolbar instead.

### Migrating from version 0.3.0

Version 0.3.0 supported only object-based plugins and `require.js` based imports.
While the object-based syntax for defining plugins remains supported, using `require` global reference is now deprecated.

A future version will remove `require` object to prevent confusion between `require` from `require.js`, and native `require` syntax;
please use `requirejs` (an alias function with the same signature) instead, or migrate to ES6-syntax plugins.
Require.js is not available in the ES6-syntax based plugins.

To migrate to the ES6-compatible syntax:

- assign the plugin object to a variable, e.g. `const plugin = { /* plugin code without changes */ };`,
- add `export default plugin;` line,
- convert `require()` calls to ES6 default imports.

## AI Tooling (Lite + Binder)

Plugin Playground supports AI-assisted extension prototyping in both JupyterLite and Binder deployments.

- In JupyterLite, you can use browser-based AI chat and completions with [Jupyter AI Lite](https://github.com/jupyterlab/jupyter-ai-lite).
- In Binder (JupyterLab), you can use the same Jupyter AI Lite tooling.

The AI chat uses [jupyterlab-chat](https://github.com/jupyterlab/jupyter-chat) with the Jupyternaut persona. Plugin Playground opens its prompts in one chat in the chat side panel. It creates a new chat file the first time after each page load, and uses the same chat until the page reloads.

### Quick Start

1. Launch Plugin Playground in Lite or Binder (or start with the `Take the Tour` tile).
2. Open `Settings > Jupyternaut Settings`.
3. Add a provider and choose a model.
4. Enter your provider API key and save.
5. Ask the assistant to draft or refine plugin code, then run `Load Current File As Extension`.

### Provider Setup Help

- [Jupyter AI Lite documentation](https://jupyter-ai-lite.readthedocs.io/en/latest/)
- [Plugin authoring skill for agents](_agents/skills/plugin-authoring/SKILL.md)

### JS Logs Ask AI

Plugin Playground adds an `Ask AI` button to JS Logs entries so you can send error text to the AI chat for debugging context. The button appears only on `error`/`critical` entries that include text content, and only when Jupyter AI Lite is available and a provider is configured.

### Command Insert Modes (Default + AI Prompt)

In the `Commands` tab, each command row includes a split `+` action and a mode dropdown:

- `Insert in selection` inserts:

  ```ts
  app.commands.execute('<command-id>');
  ```

  at the active cursor position in the current editor.

- `Prompt AI to insert` does not insert directly. It opens the AI chat and prefills a contextual prompt so AI can choose a better insertion location before you submit.

![Command insert mode dropdown with AI option](docs/images/readme/command-insert-mode-dropdown.png)

The same command row also includes the `f(n)` button to inspect command argument docs inline before insertion.

![Command argument documentation expanded in Commands tab](docs/images/readme/command-argument-docs.png)

The sidebar remembers your last-used command insert mode in:

- `commandInsertDefaultMode` (`insert` or `ai`, `insert` by default)

### Commands for AI Agents and Automation

Plugin Playground exposes command APIs for scripting, agents, and automation:

- `plugin-playground:create-new-plugin` (supports optional `{ cwd?: string, path?: string }`)
- `plugin-playground:take-tour` (supports optional `{ cwd?: string, path?: string }`)
- `plugin-playground:load-as-extension` (supports optional `{ path?: string }`)
- `plugin-playground:open-js-explorer`
- `plugin-playground:list-tokens` (supports optional `{ query?: string }`)
- `plugin-playground:list-commands` (supports optional `{ query?: string }`)
- `plugin-playground:list-extension-examples` (supports optional `{ query?: string }`)
- `plugin-playground:list-plugins` (supports optional `{ query?: string }`)
- `plugin-playground:list-settings` (supports optional `{ query?: string }`)
- `plugin-playground:export-as-extension` (supports optional `{ path?: string, format?: 'zip' | 'wheel' }`)
- `plugin-playground:share-via-link` (supports optional `{ path?: string, useBrowserSelection?: boolean, useContextTarget?: boolean }`)

Example:

```typescript
await app.commands.execute('plugin-playground:create-new-plugin', {
  cwd: 'my-extension/src',
  path: 'index.ts'
});

await app.commands.execute('plugin-playground:list-tokens', {
  query: 'notebook'
});

await app.commands.execute('plugin-playground:export-as-extension', {
  path: 'my-extension/src/index.ts'
});

await app.commands.execute('plugin-playground:export-as-extension', {
  path: 'my-extension/src/index.ts',
  format: 'wheel'
});

await app.commands.execute('plugin-playground:share-via-link', {
  path: 'my-extension'
});
```

`plugin-playground:share-via-link` shares a file or folder. If no `path` is
provided, it shares the active file. The file/folder right-click context-menu
entries use the selected browser item path automatically.
Shared payload tokens are encoded in the URL fragment (`#plugin=...`) to avoid
common query-string/request-line size limits.
In the editor toolbar, the Share action is a dropdown with `Share Single File`
and `Share Package`; package sharing is enabled when a
`package.json` is found in the current file directory or its parent directory.
Folder sharing excludes common non-exportable files by default (for example
media assets, README/docs files, and test/spec files), but you can include them
manually from the selection dialog.
By default, folder sharing always opens a file-selection dialog so you can
exclude files before creating the link. You can control this with
`shareFolderSelectionDialogMode` (`always`, `auto-excluded-or-limit`, or
`limit-only`). If the generated URL is too long, you can pick a smaller subset
of files in the same dialog.
The same action is also available from the `IPluginPlayground` API via
`shareViaLink(path?)`.

When opening a shared URL, Plugin Playground restores the shared file(s) and
opens one restored file, but does not execute it automatically. Run `Load
Current File As Extension` when you are ready.

`plugin-playground:load-as-extension` loads the active editor file. With a
`path`, it loads that file from the contents, and no editor is necessary.

List commands (`list-tokens`, `list-commands`, `list-extension-examples`,
`list-plugins`, `list-settings`) return a JSON object with:

- `query`: the filter text that was applied (`list-plugins` and `list-settings` match all the words of the text, thus `line numbers` finds `lineNumbers`)
- `total`: total number of available records
- `count`: number of records returned after filtering
- `items`: matching records

`export-as-extension` defaults to ZIP and also supports Python wheel (`format: 'wheel'`).
`export-as-extension` and `share-via-link` return operation-specific metadata
(for example, success status, paths, counts, URL length, and optional message).

## Customize JupyterLite from the Browser

In JupyterLite, Plugin Playground keeps a profile in the browser, and applies it at each page load. With the profile, you can disable plugins, change the default value of settings, and add plugins that load at each start. You can make the changes by hand, with commands, or with a prompt to the AI agent of the chat (see the [skill for agents](_agents/skills/customize-jupyterlite/SKILL.md)).

The profile is the `_profile` folder of the file browser:

| File                         | Content                                                                             | Applied                |
| ---------------------------- | ----------------------------------------------------------------------------------- | ---------------------- |
| `_profile/jupyter-lite.json` | Page config, in `jupyter-config-data`. For example `disabledExtensions`.            | On the next page load. |
| `_profile/overrides.json`    | Default values of settings, by plugin id.                                           | On the next page load. |
| `_profile/plugins/`          | Plugin files (`.ts`, `.tsx`, `.js`, `.jsx`) and plugin folders with `src/index.ts`. | At each start.         |

The two JSON files have the formats of the `jupyter-lite.json` and `overrides.json` files of a JupyterLite build, and they merge on top of the configuration of the site with the same rules. To give the same profile to all the users of a site, copy the two files to the JupyterLite build.

These commands change the two JSON files. They validate the change and return the state of the profile:

- `plugin-playground:get-profile`
- `plugin-playground:disable-plugin` and `plugin-playground:enable-plugin` (`{ id: string }`, a plugin id, or the part of the plugin ids before `:` for all the plugins of an extension)
- `plugin-playground:override-setting` (`{ plugin: string, key: string, value?: any }`, without `value` to remove the override)

```typescript
await app.commands.execute('plugin-playground:disable-plugin', {
  id: '@jupyterlab/statusbar-extension:plugin'
});

await app.commands.execute('plugin-playground:override-setting', {
  plugin: '@jupyterlab/apputils-extension:themes',
  key: 'theme',
  value: 'JupyterLab Dark'
});
```

The state has these fields: `pending` (the page config for the next page load), `applied` (the page config of this page load), `reloadRequired`, `startupPlugins`, `unapproved` (the changed files that need an approval), and `problems` (the entries that were ignored, with the reason). The result of `plugin-playground:override-setting` also has a `message` when the user set a value for the setting, because this value replaces the default value. A notification with a `Reload` button shows when a reload is necessary, and the `Profile` section of the Plugin Playground sidebar shows the state.

A change to the files of the profile needs an approval, because a link can add a file to the file browser. The commands above approve the changes that they make, and `plugin-playground:load-as-extension` approves a startup plugin when it loads the file. For the other changes (for example an edit by hand), a notification gives the changed files. Check the files, then select `Apply and reload`. Until then, the site uses the last approved profile and does not load the changed startup plugins. The `Leave safe mode` button also approves the files.

Safe mode starts the site without the profile and without the startup plugins, so that you can correct the files:

- The site uses safe mode automatically when the last start in the same browser tab did not complete.
- To use safe mode at other times, add `?safe-mode` to the URL of the application (for example `/lab/index.html?safe-mode`). The root URL of the site redirects and removes the parameter.

Notes:

- This feature is for JupyterLite only. In JupyterLab, the page config and the settings overrides belong to the server, and the plugins of a folder do not load automatically.
- The profile cannot enable a plugin that the site disabled, cannot disable Plugin Playground or the plugins that it needs, and cannot add prebuilt extensions.
- These page config options are ignored, because the application reads them before the profile: `appUrl`, `baseUrl`, `federated_extensions`, `fullLabextensionsUrl`, `fullStaticUrl`.
- The values are used as they are. JupyterLite resolves relative URLs (`./`) only in the files of the site.
- The browser keeps the files in the storage of JupyterLite, and a copy of the page config in local storage. The extension reads this copy before the application starts.

## Advanced Settings

Plugin Playground settings are available in `Settings > Settings Editor > Plugin Playground`. These settings are intended to support both quick experiments and repeatable startup workflows.

Runtime import resolution order is:

1. Known modules (`KNOWN_MODULE_NAMES` / static map)
2. Module Federation (shared scopes and federated extension modules)
3. Local/relative file imports
4. CDN (RequireJS), if allowed by policy

`allowCDN` controls whether unknown packages can be executed from a CDN. The default `awaiting-decision` mode keeps things explicit, while `always-insecure` and `never` let you enforce a fixed policy.

`requirejsCDN` defines the base URL used by RequireJS to resolve unknown package imports (for example `https://cdn.jsdelivr.net/npm/`). If you rely on external AMD packages in prototypes, this setting determines where those packages are fetched from.

`loadOnSave` enables automatic load-as-extension behavior on save for supported editor files (JavaScript and TypeScript). This is useful when iterating quickly without repeatedly triggering the load command manually.

`commandInsertDefaultMode` sets the default behavior for the `+` action in the Commands tab (`insert` for direct insertion or `ai` for AI-assisted prompt flow).

`shareFolderSelectionDialogMode` controls when folder sharing prompts for file selection (`always`, `auto-excluded-or-limit`, `limit-only`).

![Plugin Playground settings showing command insert default mode](docs/images/readme/settings-command-insert-default-mode.png)
![Plugin Playground settings showing load-on-save](docs/images/readme/settings-run-on-save.png)
![Plugin Playground settings showing folder-share dialog mode](docs/images/readme/settings-share-folder-selection-dialog-mode.png)

For startup automation, there are two complementary settings:

- `urls` is a list of plugin URLs that are fetched and loaded at startup. This is useful for hosting a plugin source file externally (for example, a gist or internal text endpoint) and keeping clients in sync.
- `plugins` is a list of plugin source strings loaded at startup. This is useful for embedding short startup plugins directly in settings. Because these are JSON strings, multiline code must encode line breaks as `\n\`.

Example:

```json5
{
  allowCDN: 'awaiting-decision',
  requirejsCDN: 'https://cdn.jsdelivr.net/npm/',
  loadOnSave: false,
  commandInsertDefaultMode: 'insert',
  urls: ['https://gist.githubusercontent.com/.../raw/plugin.ts'],
  plugins: [
    "{ \n\
      id: 'MyConsoleLoggingPlugin', \n\
      autoStart: true, \n\
      activate: function(app) { \n\
        console.log('Activated!'); \n\
      } \n\
    }"
  ]
}
```

### Open commit-pinned files in JupyterLite

The playground deployments include
[`jupyterlab-open-url-parameter`](https://github.com/jupyterlab-contrib/jupyterlab-open-url-parameter),
so you can open files directly from URL query parameters with `fromURL`.

Use raw GitHub links pinned to a commit SHA (not `github.com/.../blob/...` links), for example:

```text
https://jupyterlab-plugin-playground.readthedocs.io/en/latest/lite/lab/index.html?fromURL=https://raw.githubusercontent.com/<org>/<repo>/<commit-sha>/<path-to-file>
```

Replace `<commit-sha>` with the exact commit you want to lock to.

You can repeat `fromURL` to open multiple files in one launch.

## Contributing

### Development install

You will need NodeJS to build the extension package.

```bash
# Clone the repo to your local environment
# Change directory to the jupyterlab-plugin-playground directory
# Install package in development mode
pip install -e .
# Link your development version of the extension with JupyterLab
jupyter labextension develop . --overwrite
# Rebuild extension Typescript source after making changes
jlpm run build
```

### Pre-commit hooks

Install and enable hooks:

```bash
python -m pip install pre-commit
pre-commit install
```

Run all configured hooks once after setup:

```bash
pre-commit run --all-files
```

Useful commands:

- `pre-commit run --files <path ...>`: run hooks for specific files only.
- `pre-commit autoupdate`: update pinned hook versions.

You can watch the source directory and run JupyterLab at the same time in different terminals to watch for changes in the extension's source and automatically rebuild the extension.

```bash
# Watch the source directory in one terminal, automatically rebuilding when needed
jlpm run watch
# Run JupyterLab in another terminal
jupyter lab
```

With the watch command running, every saved change will immediately be built locally and available in your running JupyterLab. Refresh JupyterLab to load the change in your browser (you may need to wait several seconds for the extension to be rebuilt).

By default, the `jlpm run build` command generates the source maps for this extension to make it easier to debug using the browser dev tools. To also generate source maps for the JupyterLab core extensions, you can run the following command:

```bash
jupyter lab build --minimize=False
```

### Integration tests

Integration tests live in `ui-tests` (Playwright + Galata).

Run from repository root:

```bash
jlpm run build:prod
jlpm run test:integration
jlpm run test:integration:lite
jlpm run docs:screenshots
```

`test:integration:lite` builds a JupyterLite site and tests the profile
in it. It needs `jupyterlite-core` and `jupyter-ai-lite` (see
`docs/environment.yml`).

setup:

```bash
cd ui-tests
jlpm install
jlpm playwright install chromium
```

See `ui-tests/README.md` for focused test commands.

### Development uninstall

```bash
pip uninstall jupyterlab-plugin-playground
```

In development mode, you will also need to remove the symlink created by `jupyter labextension develop`
command. To find its location, you can run `jupyter labextension list` to figure out where the `labextensions`
folder is located. Then you can remove the symlink named `@jupyterlab/plugin-playground` within that folder.

### Packaging the extension

See [RELEASE](RELEASE.md)
