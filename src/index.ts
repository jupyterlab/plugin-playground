import ts from 'typescript';

import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin,
  JupyterLab
} from '@jupyterlab/application';

import { ISettingRegistry } from '@jupyterlab/settingregistry';

import {
  Dialog,
  MainAreaWidget,
  Notification,
  showDialog,
  showErrorMessage,
  ICommandPalette,
  IToolbarWidgetRegistry,
  ToolbarButton
} from '@jupyterlab/apputils';

import {
  ILogConsoleTracker,
  ILogEntryActionRegistry,
  type ILogEntryActionMessage
} from 'jupyterlab-js-logs';

import { Signal } from '@lumino/signaling';

import { DocumentRegistry, IDocumentWidget } from '@jupyterlab/docregistry';

import { FileEditor, IEditorTracker } from '@jupyterlab/fileeditor';
import { IFileBrowserFactory } from '@jupyterlab/filebrowser';

import { ILauncher } from '@jupyterlab/launcher';
import { IMainMenu } from '@jupyterlab/mainmenu';

import {
  IFrame,
  fileUploadIcon,
  infoIcon,
  offlineBoltIcon,
  SidePanel
} from '@jupyterlab/ui-components';

import { IDocumentManager } from '@jupyterlab/docmanager';
import { PageConfig, PathExt } from '@jupyterlab/coreutils';

import { Contents } from '@jupyterlab/services';
import { ICompletionProviderManager } from '@jupyterlab/completer';

import { PluginLoader, PluginLoadingError } from './loader';

import { markStartComplete } from './preboot';

import { PluginTranspiler } from './transpiler';

import { loadKnownModule } from './modules';

import {
  discoverFederatedKnownModules,
  type IKnownModule,
  listKnownModules,
  registerCoreKnownModules,
  registerKnownModule
} from './known-modules';

import { formatErrorWithResult } from './errors';

import { ImportResolver } from './resolver';

import { IRequireJS, RequireJSLoader } from './requirejs';

import {
  type CommandInsertMode,
  filterCommandRecords,
  filterTokenRecords,
  TokenSidebar
} from './token-sidebar';

import { ExampleSidebar, filterExampleRecords } from './example-sidebar';
import { LoadedPluginsSidebar } from './loaded-plugins-sidebar';
import { ProfileSidebar } from './profile-sidebar';
import { createFloatingUrlLoadHint } from './components/url-load-hint';

import { loadOnSaveToggleIcon, runTileIcon, tokenSidebarIcon } from './icons';

import {
  CommandCompletionProvider,
  getCommandArgumentCount,
  getCommandArgumentDocumentation,
  type ICommandArgumentDocumentation,
  getCommandRecords
} from './command-completion';

import { ContentUtils } from './contents';
import {
  ProfileManager,
  filterPluginRecords,
  filterSettingRecords,
  LIST_PLUGINS_ARGS_SCHEMA,
  LIST_SETTINGS_ARGS_SCHEMA,
  OVERRIDE_SETTING_ARGS_SCHEMA,
  SET_PLUGIN_ENABLED_ARGS_SCHEMA
} from './profile';
import {
  ensurePluginActivateAppContext,
  findPluginActivateAppParameterName,
  insertImportStatement,
  insertTokenDependency,
  parseTokenReference
} from './token-insertion';

import { downloadArchive, IArchiveEntry } from './archive';
import { createTemplateArchive } from './export-template';
import {
  hasPluginPlaygroundTourSupport,
  launchPluginPlaygroundTour,
  PLUGIN_PLAYGROUND_TOUR_MISSING_HINT
} from './tour';
import {
  DEFAULT_EXPORT_ARCHIVE_FORMAT,
  EXPORT_EXTENSION_TOOLBAR_ITEM,
  ExportToolbarController,
  type ExportArchiveFormat
} from './export-toolbar';
import {
  SHARE_LINK_TOOLBAR_ITEM,
  SHARE_VIA_LINK_ARGS_SCHEMA,
  ShareViaLinkController,
  type IPluginShareResult
} from './share-via-link-controller';
import { createPythonWheelArchive } from './wheel';

import { ReadonlyPartialJSONObject, Token } from '@lumino/coreutils';

import { AccordionPanel, MenuBar, Widget } from '@lumino/widgets';

import { IPlugin } from '@lumino/application';

export type { IPluginShareResult } from './share-via-link-controller';

/*
 * The lint rule for the plugin arguments reads identifiers only.
 */
const IInfo = JupyterLab.IInfo;
type IInfo = JupyterLab.IInfo;

namespace CommandIDs {
  export const createNewFile = 'plugin-playground:create-new-plugin';
  export const createNewFileWithAI =
    'plugin-playground:create-new-plugin-with-ai';
  export const takeTour = 'plugin-playground:take-tour';
  export const createNewFileFromNotebookTree =
    'plugin-playground:create-new-plugin-from-notebook-tree';
  export const createNewFileWithAIFromNotebookTree =
    'plugin-playground:create-new-plugin-with-ai-from-notebook-tree';
  export const takeTourFromNotebookTree =
    'plugin-playground:take-tour-from-notebook-tree';
  export const loadCurrentAsExtension = 'plugin-playground:load-as-extension';
  export const exportAsExtension = 'plugin-playground:export-as-extension';
  export const shareViaLink = 'plugin-playground:share-via-link';
  export const openJSImportExplorer = 'plugin-playground:open-js-explorer';
  export const listTokens = 'plugin-playground:list-tokens';
  export const listCommands = 'plugin-playground:list-commands';
  export const listExtensionExamples =
    'plugin-playground:list-extension-examples';
  export const listPlugins = 'plugin-playground:list-plugins';
  export const listSettings = 'plugin-playground:list-settings';
  export const getProfile = 'plugin-playground:get-profile';
  export const disablePlugin = 'plugin-playground:disable-plugin';
  export const enablePlugin = 'plugin-playground:enable-plugin';
  export const overrideSetting = 'plugin-playground:override-setting';
}

type PluginLoadStatus =
  | 'loaded'
  | 'editor-not-active'
  | 'loading-failed'
  | 'autostart-failed';

interface IPluginLoadResult {
  status: PluginLoadStatus;
  ok: boolean;
  path: string | null;
  pluginIds: string[];
  transpiled: boolean | null;
  message?: string;
  skippedAutoStartPluginIds?: string[];
}

interface IPluginLoadQueueOptions {
  notifyResult?: boolean;
}

/**
 * Result metadata returned by export command executions.
 */
interface IPluginExportResult {
  ok: boolean;
  archiveName: string | null;
  rootPath: string | null;
  fileCount: number;
  message?: string;
}

/**
 * Fully resolved context required to build an export archive.
 */
interface IResolvedExportContext {
  archiveName: string;
  rootPath: string;
  archiveEntries: IArchiveEntry[];
  usedTemplate: boolean;
}

interface ILayoutHideSelection {
  hideAll: boolean;
  hideMenu: boolean;
  hideStatusBar: boolean;
}

const PLUGIN_TEMPLATE = `import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin,
} from '@jupyterlab/application';

/**
 * This is an example hello world plugin.
 * Open Command Palette with Ctrl+Shift+C
 * (Command+Shift+C on Mac) and select
 * "Load Current File as Extension"
 */
const plugin: JupyterFrontEndPlugin<void> = {
  id: 'hello-world:plugin',
  autoStart: true,
  activate: (app: JupyterFrontEnd) => {
    alert('Hello World!');
  },
};

export default plugin;
`;

interface IPrivateServiceStore {
  _serviceMap?: Map<Token<string>, string>;
  _services?: Map<Token<string>, string>;
  _delegate?: IPrivateServiceStore | null;
  pluginRegistry?: IPrivatePluginRegistry | null;
}

interface IPrivatePluginRegistry {
  _services?: Map<Token<string>, string>;
  _plugins?: Map<string, IPrivatePluginData>;
}

interface IPrivatePluginData {
  provides?: Token<string> | null;
  requires?: Token<string>[];
  optional?: Token<string>[];
  description?: unknown;
  plugin?: {
    description?: unknown;
  };
}

const EXTENSION_EXAMPLES_ROOT = 'extension-examples';
const LIST_QUERY_ARGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    query: {
      type: 'string',
      description:
        'Optional filter text. Matches records case-insensitively by visible text fields (such as id, label, caption, name, or description, depending on record type).'
    }
  }
};

const LOAD_AS_EXTENSION_ARGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: {
      type: 'string',
      description:
        'Optional contents path of the file to load. When omitted, the active editor file is used.'
    }
  }
};

const EXPORT_AS_EXTENSION_ARGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: {
      type: 'string',
      description:
        'Optional contents path of the file to export. When omitted, the active editor file is used.'
    },
    format: {
      type: 'string',
      enum: ['zip', 'wheel'],
      description:
        'Optional archive format (default: "zip"). Use "zip" for folder export or "wheel" for a Python package (.whl).'
    }
  }
};

const CREATE_PLUGIN_ARGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cwd: {
      type: 'string',
      description:
        'Optional current working directory. Used as the default parent directory when `path` is not provided and as the base for relative `path` values.'
    },
    path: {
      type: 'string',
      description:
        'Optional file path. Relative paths are resolved from the current working directory; paths starting with "/" are resolved from the workspace root. If no extension is provided, ".ts" is appended.'
    }
  }
};

const CREATE_PLUGIN_FROM_NOTEBOOK_TREE_ARGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cwd: {
      type: 'string',
      description:
        'Optional current working directory used as the default parent directory for the new file.'
    }
  }
};
const LOAD_AS_EXTENSION_TOOLBAR_ITEM = 'load-as-extension';
const LOAD_ON_SAVE_TOGGLE_TOOLBAR_ITEM = 'plugin-playground-load-on-save';
const LOAD_ON_SAVE_CHECKBOX_LABEL = 'Run on save';
const LOAD_ON_SAVE_SETTING = 'loadOnSave';
const COMMAND_INSERT_DEFAULT_MODE_SETTING = 'commandInsertDefaultMode';
const LOAD_ON_SAVE_ENABLED_DESCRIPTION =
  'Toggle auto-loading this file as an extension on save';
const LOAD_ON_SAVE_DISABLED_DESCRIPTION =
  'Auto load on save is available for JavaScript and TypeScript files';
const JUPYTERLAB_CHAT_CREATE_COMMAND = 'jupyterlab-chat:create';
const JUPYTERLAB_CHAT_OPEN_WITH_MESSAGE_COMMAND =
  'jupyterlab-chat:openWithMessage';
const JUPYTERNAUT_LITE_OPEN_SETTINGS_COMMAND =
  '@jupyter-ai/jupyternaut-lite:open-settings';
const JUPYTERNAUT_LITE_SETTINGS_PLUGIN_ID =
  '@jupyter-ai/jupyternaut-lite:settings-model';
const AI_CHAT_INSTALL_HINT =
  'Jupyter AI Lite is unavailable. Install the jupyter-ai-lite extension and reload the application.';
const AI_PROVIDER_SETUP_HINT = 'No AI provider configured.';
const ASK_AI_LOG_ENTRY_ACTION_ID = 'plugin-playground:ask-ai-log-entry';
const LOG_ENTRY_PROMPT_MAX_OUTPUT_LENGTH = 8000;
type AIChatErrorCode = 'install-unavailable' | 'provider-setup-required';
type AIChatOpenStatus =
  | 'opened'
  | 'provider-setup-required'
  | 'install-unavailable'
  | 'failed';

class AIChatError extends Error {
  constructor(readonly code: AIChatErrorCode, message: string) {
    super(message);
    this.name = 'AIChatError';
  }
}

const DEFAULT_COMMAND_INSERT_MODE: CommandInsertMode = 'insert';
const ARCHIVE_EXCLUDED_DIRECTORIES = new Set([
  '.git',
  '.ipynb_checkpoints',
  '__pycache__',
  'node_modules'
]);
const ARCHIVE_FILE_READ_CONCURRENCY = 8;
const HIDE_QUERY_KEY = 'hide';
const HIDE_QUERY_VALUE_ALL = 'all';
const HIDE_QUERY_VALUE_MENU = 'menu';
const HIDE_QUERY_VALUE_STATUSBAR = 'statusbar';
const EMPTY_LAYOUT_HIDE_SELECTION: ILayoutHideSelection = {
  hideAll: false,
  hideMenu: false,
  hideStatusBar: false
};
const URL_LOADED_EDITOR_HINT_CLASS = 'jp-PluginPlayground-urlLoadedEditorHint';
const URL_LOADED_EDITOR_HINT_TITLE = 'Load as Extension';
const URL_LOADED_EDITOR_HINT_MESSAGE =
  'Run this shared file in the playground.';
const URL_LOADED_EDITOR_HINT_DISMISS_LABEL = 'Close load as extension hint';
const NOTEBOOK_FILE_BROWSER_FACTORY = 'FileBrowser';
const NOTEBOOK_NEW_DROPDOWN_TOOLBAR_ITEM = 'new-dropdown';
const NOTEBOOK_TREE_OPEN_SIDEBAR_KEY =
  'plugin-playground:open-sidebar-from-tree';
const NOTEBOOK_TREE_OPEN_AI_CHAT_KEY =
  'plugin-playground:open-ai-chat-from-tree';
const DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX =
  'plugin-playground:dynamic-settings:';
const NOTEBOOK_SHELL_PLUGIN_ID =
  '@jupyter-notebook/application-extension:shell';
const NOTEBOOK_TREE_WIDGET_PLUGIN_ID =
  '@jupyter-notebook/tree-extension:widget';

export interface IPluginPlayground {
  registerKnownModule(known: IKnownModule): Promise<void>;
  shareViaLink(path?: string): Promise<IPluginShareResult>;
}

export const IPluginPlayground = new Token<IPluginPlayground>(
  '@jupyterlab/plugin-playground:IPluginPlayground'
);

class PluginPlayground {
  constructor(
    protected app: JupyterFrontEnd,
    protected settingRegistry: ISettingRegistry,
    commandPalette: ICommandPalette,
    protected editorTracker: IEditorTracker,
    protected fileBrowserFactory: IFileBrowserFactory | null,
    launcher: ILauncher | null,
    protected documentManager: IDocumentManager | null,
    protected settings: ISettingRegistry.ISettings,
    protected requirejs: IRequireJS,
    toolbarWidgetRegistry: IToolbarWidgetRegistry,
    protected logConsoleTracker: ILogConsoleTracker | null,
    info: IInfo | null
  ) {
    registerCoreKnownModules();
    this._layoutHideFromInitialUrl =
      typeof window !== 'undefined'
        ? this._layoutHideSelectionFromUrl(window.location.href)
        : EMPTY_LAYOUT_HIDE_SELECTION;

    this._shareViaLinkController = new ShareViaLinkController({
      app: this.app,
      editorTracker: this.editorTracker,
      fileBrowserFactory: this.fileBrowserFactory,
      settings: this.settings,
      commandId: CommandIDs.shareViaLink,
      readSourceFileForExport: this._readSourceFileForExport.bind(this),
      collectArchiveFilePaths: this._collectArchiveFilePaths.bind(this),
      mapWithConcurrency: this._mapWithConcurrency.bind(this),
      relativePath: this._relativePath.bind(this),
      joinPath: this._joinPath.bind(this),
      onShowSharedFileToolbarCue: this._showSharedFileToolbarCue.bind(this)
    });
    this._installDynamicSettingsConnectorShim();
    this._restoreDynamicSettingPluginsFromStorage();
    this._profile = new ProfileManager({
      app,
      info,
      settingRegistry
    });

    loadKnownModule('@jupyter-widgets/base').then((module: any) => {
      // Define the widgets base module for RequireJS (left for compatibility only)
      requirejs.define('@jupyter-widgets/base', [], () => module);
    });

    app.commands.addCommand(CommandIDs.loadCurrentAsExtension, {
      label: 'Load Current File As Extension',
      caption:
        'Load the active editor file as an extension for plugin development',
      describedBy: { args: LOAD_AS_EXTENSION_ARGS_SCHEMA },
      icon: args => (args['isPalette'] ? undefined : runTileIcon),
      isEnabled: args => {
        if (typeof args.path === 'string') {
          return true;
        }
        const currentWidget = editorTracker.currentWidget;
        if (!currentWidget || currentWidget !== app.shell.currentWidget) {
          return false;
        }
        return this._isSupportedPluginSourceFile(
          ContentUtils.normalizeContentsPath(currentWidget.context.path)
        );
      },
      isVisible: args => {
        if (typeof args.path === 'string') {
          return true;
        }
        const currentWidget = editorTracker.currentWidget;
        if (!currentWidget || currentWidget !== app.shell.currentWidget) {
          return false;
        }
        return this._isSupportedPluginSourceFile(
          ContentUtils.normalizeContentsPath(currentWidget.context.path)
        );
      },
      execute: async args => {
        if (typeof args.path === 'string') {
          return this._loadPluginFromPath(args.path);
        }
        const currentWidget = editorTracker.currentWidget;
        if (currentWidget && currentWidget === app.shell.currentWidget) {
          if (this._sharedFileCueWidgetId === currentWidget.id) {
            this._dismissSharedFileCue?.();
          }
          const currentText = currentWidget.context.model.toString();
          return this._queuePluginLoad(currentText, currentWidget.context.path);
        }
        return {
          status: 'editor-not-active',
          ok: false,
          path: null,
          pluginIds: [],
          transpiled: null,
          message: 'No active editor is available.'
        } as IPluginLoadResult;
      }
    });

    app.commands.addCommand(CommandIDs.exportAsExtension, {
      label: 'Export Plugin Folder As Extension',
      caption:
        'Download the active plugin folder as an extension archive (.zip or .whl)',
      describedBy: { args: EXPORT_AS_EXTENSION_ARGS_SCHEMA },
      icon: args => (args['isPalette'] ? undefined : fileUploadIcon),
      isEnabled: () => this.documentManager !== null,
      execute: async args => {
        const exportFormat: ExportArchiveFormat =
          args.format === 'wheel' ? 'wheel' : DEFAULT_EXPORT_ARCHIVE_FORMAT;
        const requestedPath =
          typeof args.path === 'string'
            ? ContentUtils.normalizeContentsPath(args.path)
            : '';
        if (requestedPath) {
          return this._exportAsExtension(
            requestedPath,
            undefined,
            exportFormat
          );
        }

        const currentWidget = editorTracker.currentWidget;
        if (!currentWidget || currentWidget !== app.shell.currentWidget) {
          return {
            ok: false,
            archiveName: null,
            rootPath: null,
            fileCount: 0,
            message:
              'No active editor is available. Pass a path argument to export a specific file.'
          } as IPluginExportResult;
        }

        return this._exportAsExtension(
          ContentUtils.normalizeContentsPath(currentWidget.context.path),
          currentWidget.context.model.toString(),
          exportFormat
        );
      }
    });

    app.commands.addCommand(CommandIDs.shareViaLink, {
      label: this._shareViaLinkController.commandLabel.bind(
        this._shareViaLinkController
      ),
      caption: this._shareViaLinkController.commandCaption.bind(
        this._shareViaLinkController
      ),
      describedBy: { args: SHARE_VIA_LINK_ARGS_SCHEMA },
      icon: args =>
        args['isPalette']
          ? undefined
          : this._shareViaLinkController.commandIcon(args),
      isEnabled: this._shareViaLinkController.isCommandEnabled.bind(
        this._shareViaLinkController
      ),
      execute: this._shareViaLinkController.executeCommand.bind(
        this._shareViaLinkController
      )
    });

    toolbarWidgetRegistry.addFactory<IDocumentWidget<FileEditor>>(
      'Editor',
      SHARE_LINK_TOOLBAR_ITEM,
      this._shareViaLinkController.createToolbarWidget.bind(
        this._shareViaLinkController
      )
    );

    toolbarWidgetRegistry.addFactory<IDocumentWidget<FileEditor>>(
      'Editor',
      LOAD_AS_EXTENSION_TOOLBAR_ITEM,
      widget => this._createLoadAsExtensionToolbarWidget(widget)
    );

    toolbarWidgetRegistry.addFactory<IDocumentWidget<FileEditor>>(
      'Editor',
      LOAD_ON_SAVE_TOGGLE_TOOLBAR_ITEM,
      widget => this._createLoadOnSaveToggleWidget(widget)
    );
    toolbarWidgetRegistry.addFactory<IDocumentWidget<FileEditor>>(
      'Editor',
      EXPORT_EXTENSION_TOOLBAR_ITEM,
      widget =>
        this._exportToolbar.createWidget({
          editorWidget: widget,
          hasDocumentManager: () => this.documentManager !== null,
          onExport: async format => {
            return (await this.app.commands.execute(
              CommandIDs.exportAsExtension,
              {
                format
              }
            )) as IPluginExportResult;
          }
        })
    );

    editorTracker.widgetAdded.connect(
      (_sender: IEditorTracker, widget: IDocumentWidget<FileEditor>) => {
        const onSaveState = (
          _context: DocumentRegistry.Context,
          state: DocumentRegistry.SaveState
        ) => {
          const normalizedPath = ContentUtils.normalizeContentsPath(
            widget.context.path
          );
          if (state === 'completed' && this._shouldLoadOnSave(normalizedPath)) {
            const currentText = widget.context.model.toString();
            void this._queuePluginLoad(currentText, widget.context.path, {
              notifyResult: false
            });
          }
        };
        widget.context.saveState.connect(onSaveState);
        widget.disposed.connect(() => {
          widget.context.saveState.disconnect(onSaveState);
        });
      }
    );

    commandPalette.addItem({
      command: CommandIDs.loadCurrentAsExtension,
      category: 'Plugin Playground',
      args: { isPalette: true }
    });

    commandPalette.addItem({
      command: CommandIDs.exportAsExtension,
      category: 'Plugin Playground',
      args: { isPalette: true }
    });

    commandPalette.addItem({
      command: CommandIDs.shareViaLink,
      category: 'Plugin Playground',
      args: { isPalette: true }
    });

    app.commands.addCommand(CommandIDs.openJSImportExplorer, {
      label: 'Open Packages Reference',
      caption: 'Browse package docs, repository links, and package metadata.',
      describedBy: { args: null },
      execute: async () => {
        await app.restored;
        this._openPackagesReference();
      }
    });

    commandPalette.addItem({
      command: CommandIDs.openJSImportExplorer,
      category: 'Plugin Playground',
      args: {}
    });

    app.commands.addCommand(CommandIDs.createNewFile, {
      label: args =>
        args['isPalette']
          ? 'Plugin Playground: Start from File'
          : 'Start from File',
      caption:
        'Create a new TypeScript plugin file and open the playground sidebar',
      describedBy: { args: CREATE_PLUGIN_ARGS_SCHEMA },
      icon: args => (args['isPalette'] ? undefined : tokenSidebarIcon),
      execute: async args => {
        const rawPathArg =
          typeof args.path === 'string' ? args.path.trim() : '';
        const isRootRelativePath = rawPathArg.startsWith('/');
        const rawCwdArg = typeof args.cwd === 'string' ? args.cwd.trim() : '';
        const normalizedCwdArg = ContentUtils.normalizeContentsPath(rawCwdArg);
        const createInPath =
          !isRootRelativePath && normalizedCwdArg ? normalizedCwdArg : '';

        const model = await app.serviceManager.contents.newUntitled({
          ...(createInPath ? { path: createInPath } : {}),
          type: 'file',
          ext: 'ts'
        });

        let openPath = model.path;
        const normalizedPathArg =
          ContentUtils.normalizeContentsPath(rawPathArg);
        if (normalizedPathArg) {
          const baseDirectory = ContentUtils.normalizeContentsPath(
            PathExt.dirname(model.path)
          );
          let targetPath = isRootRelativePath
            ? normalizedPathArg
            : ContentUtils.normalizeContentsPath(
                PathExt.join(baseDirectory, normalizedPathArg)
              );

          if (!/\.[^/]+$/.test(targetPath)) {
            targetPath = `${targetPath}.ts`;
          }

          if (targetPath !== model.path) {
            const targetDirectory = ContentUtils.normalizeContentsPath(
              PathExt.dirname(targetPath)
            ).replace(/^\.$/, '');
            if (targetDirectory) {
              await ContentUtils.ensureContentsDirectory(
                app.serviceManager,
                targetDirectory
              );
            }
            openPath = (
              await app.serviceManager.contents.rename(model.path, targetPath)
            ).path;
          }
        }

        await app.commands.execute('docmanager:open', {
          path: openPath,
          factory: 'Editor'
        });

        const normalizedOpenPath = ContentUtils.normalizeContentsPath(openPath);
        let widget: IDocumentWidget<FileEditor> | null = null;
        editorTracker.forEach(candidate => {
          if (
            !widget &&
            ContentUtils.normalizeContentsPath(candidate.context.path) ===
              normalizedOpenPath
          ) {
            widget = candidate;
          }
        });
        if (!widget) {
          widget = editorTracker.currentWidget;
        }
        const activeWidget = widget;
        if (activeWidget) {
          activeWidget.content.ready.then(() => {
            activeWidget.content.model.sharedModel.setSource(PLUGIN_TEMPLATE);
          });
        }
        this._openPlaygroundSidebar();
        return activeWidget;
      }
    });

    commandPalette.addItem({
      command: CommandIDs.createNewFile,
      category: 'Plugin Playground',
      args: { isPalette: true }
    });

    app.commands.addCommand(CommandIDs.createNewFileWithAI, {
      label: args =>
        args['isPalette']
          ? 'Plugin Playground: Build with AI'
          : 'Build with AI',
      caption:
        'Create a new TypeScript plugin file and open AI chat setup for guided building',
      describedBy: { args: CREATE_PLUGIN_ARGS_SCHEMA },
      icon: args => (args['isPalette'] ? undefined : offlineBoltIcon),
      execute: async args => {
        const chatStatus = await this._openAIChatWithSetupFallback();
        if (chatStatus === 'provider-setup-required') {
          return null;
        }
        const activeWidget = (await app.commands.execute(
          CommandIDs.createNewFile,
          args
        )) as IDocumentWidget<FileEditor> | null;
        if (chatStatus === 'opened') {
          await this._openAIChatWithSetupFallback(
            activeWidget
              ? {
                  input: this._buildNewPluginAIPrompt(activeWidget.context.path)
                }
              : undefined
          );
        }
        return activeWidget;
      }
    });

    commandPalette.addItem({
      command: CommandIDs.createNewFileWithAI,
      category: 'Plugin Playground',
      args: { isPalette: true }
    });

    app.commands.addCommand(CommandIDs.takeTour, {
      label: args =>
        args['isPalette']
          ? 'Plugin Playground: Take the Tour'
          : 'Take the Tour',
      caption:
        'Open a guided walkthrough of Plugin Playground, extension examples, and AI setup',
      describedBy: { args: CREATE_PLUGIN_ARGS_SCHEMA },
      icon: args => (args['isPalette'] ? undefined : infoIcon),
      execute: async args => {
        if (!hasPluginPlaygroundTourSupport(app)) {
          Notification.warning(
            `${PLUGIN_PLAYGROUND_TOUR_MISSING_HINT} Install "jupyterlab-tour" and reload JupyterLab.`,
            {
              autoClose: 7000
            }
          );
          return {
            ok: false,
            message: PLUGIN_PLAYGROUND_TOUR_MISSING_HINT
          };
        }

        try {
          await this._preparePluginPlaygroundTourContext(args);
          await launchPluginPlaygroundTour(app);
          return { ok: true };
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          Notification.warning(`Could not start the tour: ${message}`, {
            autoClose: 7000
          });
          return {
            ok: false,
            message
          };
        }
      }
    });

    commandPalette.addItem({
      command: CommandIDs.takeTour,
      category: 'Plugin Playground',
      args: { isPalette: true }
    });

    app.commands.addCommand(CommandIDs.listTokens, {
      label: 'List Extension Tokens (Playground)',
      caption: 'List available token strings',
      describedBy: { args: LIST_QUERY_ARGS_SCHEMA },
      execute: args => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const tokens = this._getTokenRecords();
        const items = filterTokenRecords(tokens, query);
        return {
          query,
          total: tokens.length,
          count: items.length,
          items: [...items]
        };
      }
    });

    app.commands.addCommand(CommandIDs.listCommands, {
      label: 'List Extension Commands (Playground)',
      caption: 'List available command IDs',
      describedBy: { args: LIST_QUERY_ARGS_SCHEMA },
      execute: args => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const commands = getCommandRecords(this.app);
        const items = filterCommandRecords(commands, query);
        return {
          query,
          total: commands.length,
          count: items.length,
          items: [...items]
        };
      }
    });

    app.commands.addCommand(CommandIDs.listExtensionExamples, {
      label: 'List Extension Examples (Playground)',
      caption: 'List available extension examples',
      describedBy: { args: LIST_QUERY_ARGS_SCHEMA },
      execute: async args => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const examples = await this._discoverExtensionExamples();
        const items = filterExampleRecords(examples, query);
        return {
          query,
          total: examples.length,
          count: items.length,
          items: [...items]
        };
      }
    });

    app.commands.addCommand(CommandIDs.listPlugins, {
      label: 'List Application Plugins (Playground)',
      caption: 'List the plugins of the application and their state',
      describedBy: { args: LIST_PLUGINS_ARGS_SCHEMA },
      execute: args => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const plugins = this._profile.listPlugins();
        const items = filterPluginRecords(plugins, query);
        return {
          query,
          total: plugins.length,
          count: items.length,
          items: [...items]
        };
      }
    });

    app.commands.addCommand(CommandIDs.listSettings, {
      label: 'List Application Settings (Playground)',
      caption: 'List the settings of the application and their default values',
      describedBy: { args: LIST_SETTINGS_ARGS_SCHEMA },
      execute: async args => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const settings = await this._profile.listSettings();
        const items = filterSettingRecords(settings, query);
        return {
          query,
          total: settings.length,
          count: items.length,
          items: [...items]
        };
      }
    });

    app.commands.addCommand(CommandIDs.getProfile, {
      label: 'Get Profile (Playground)',
      caption:
        'Read the profile stored in the browser: disabled plugins, settings overrides, startup plugins, and whether a reload is required',
      describedBy: { args: null },
      execute: () => this._profile.refresh()
    });

    app.commands.addCommand(CommandIDs.disablePlugin, {
      label: 'Disable Plugin (Playground)',
      caption:
        'Disable a plugin or an extension from the next page load, and store the choice in the browser',
      describedBy: { args: SET_PLUGIN_ENABLED_ARGS_SCHEMA },
      execute: args =>
        this._profile.setPluginEnabled(String(args.id ?? ''), false)
    });

    app.commands.addCommand(CommandIDs.enablePlugin, {
      label: 'Enable Plugin (Playground)',
      caption:
        'Enable again, from the next page load, a plugin or an extension that the profile disabled',
      describedBy: { args: SET_PLUGIN_ENABLED_ARGS_SCHEMA },
      execute: args =>
        this._profile.setPluginEnabled(String(args.id ?? ''), true)
    });

    app.commands.addCommand(CommandIDs.overrideSetting, {
      label: 'Override Setting Default (Playground)',
      caption:
        'Change the default value of a setting from the next page load, and store it in the browser',
      describedBy: { args: OVERRIDE_SETTING_ARGS_SCHEMA },
      execute: args =>
        this._profile.overrideSetting(
          String(args.plugin ?? ''),
          String(args.key ?? ''),
          args.value
        )
    });

    // Some applications, as the notebook one, do not always resolve `restored`.
    void app.started
      .then(() => this._startProfile())
      .catch(error => {
        console.warn('Failed to start the profile.', error);
      });

    app.restored.then(async () => {
      const settings = this.settings;
      this._updateSettings(requirejs, settings);
      this._refreshExtensionPoints();
      const tokenSidebar = new TokenSidebar({
        getTokens: this._getTokenRecords.bind(this),
        getCommands: () => getCommandRecords(this.app),
        getKnownModules: () => listKnownModules(),
        getCommandArguments: commandId =>
          getCommandArgumentDocumentation(this.app, commandId),
        getCommandArgumentCount: commandId =>
          getCommandArgumentCount(this.app, commandId),
        discoverKnownModules: force => discoverFederatedKnownModules({ force }),
        openDocumentationLink: this._openDocumentationLink.bind(this),
        onInsertImport: this._insertTokenImport.bind(this),
        isImportEnabled: this._canInsertImport.bind(this),
        onSetCommandInsertMode: this._setCommandInsertMode.bind(this),
        onInsertCommand: this._insertCommandExecution.bind(this),
        getCommandInsertMode: () => this._commandInsertMode,
        isCommandInsertEnabled: this._hasEditableEditor.bind(this)
      });
      this._tokenSidebar = tokenSidebar;
      tokenSidebar.id = 'jp-plugin-token-sidebar';
      tokenSidebar.title.label = 'Extension Points';
      tokenSidebar.title.caption = 'Available extension points for plugin';
      tokenSidebar.title.icon = tokenSidebarIcon;

      const exampleSidebar = new ExampleSidebar({
        fetchExamples: this._discoverExtensionExamples.bind(this),
        onOpenExample: this._openExtensionExample.bind(this),
        onOpenReadme: this._openExtensionExampleReadme.bind(this)
      });
      exampleSidebar.id = 'jp-plugin-example-sidebar';
      exampleSidebar.title.label = 'Extension Examples';
      exampleSidebar.title.caption =
        'Browse plugin examples from jupyterlab/extension-examples';

      const loadedPluginsSidebar = new LoadedPluginsSidebar({
        getLoadedPlugins: this._getLoadedPluginRecords.bind(this),
        onDeactivate: this._deactivateLoadedPlugin.bind(this)
      });
      this._loadedPluginsSidebar = loadedPluginsSidebar;
      loadedPluginsSidebar.id = 'jp-plugin-loaded-sidebar';
      loadedPluginsSidebar.title.label = 'Currently Loaded Plugins';
      loadedPluginsSidebar.title.caption =
        'Playground-loaded plugins active in this session';

      const playgroundSidebar = new SidePanel();
      playgroundSidebar.id = 'jp-plugin-playground-sidebar';
      playgroundSidebar.title.caption = 'Plugin Playground helper panels';
      playgroundSidebar.title.icon = tokenSidebarIcon;
      playgroundSidebar.addWidget(tokenSidebar);
      playgroundSidebar.addWidget(exampleSidebar);
      playgroundSidebar.addWidget(loadedPluginsSidebar);
      if (this._profile.isSupported) {
        const profileSidebar = new ProfileSidebar({
          manager: this._profile,
          onOpenFile: path => {
            void app.commands.execute('docmanager:open', {
              path,
              factory: 'Editor'
            });
          }
        });
        profileSidebar.id = 'jp-plugin-profile-sidebar';
        profileSidebar.title.label = 'Profile';
        profileSidebar.title.caption =
          'Profile of this JupyterLite site, stored in the browser';
        playgroundSidebar.addWidget(profileSidebar);
      }
      this.app.shell.add(playgroundSidebar, 'right', { rank: 650 });
      this._playgroundSidebar = playgroundSidebar;
      this._expandPlaygroundSidebarSections();
      if (typeof window !== 'undefined') {
        const shouldOpenFromTree = window.sessionStorage.getItem(
          NOTEBOOK_TREE_OPEN_SIDEBAR_KEY
        );
        if (shouldOpenFromTree === '1') {
          window.sessionStorage.removeItem(NOTEBOOK_TREE_OPEN_SIDEBAR_KEY);
          this._openPlaygroundSidebar();
        }
        const shouldOpenAIChatFromTree = window.sessionStorage.getItem(
          NOTEBOOK_TREE_OPEN_AI_CHAT_KEY
        );
        if (shouldOpenAIChatFromTree === '1') {
          window.sessionStorage.removeItem(NOTEBOOK_TREE_OPEN_AI_CHAT_KEY);
          void this._openAIChatWithSetupFallback();
        }
      }

      app.shell.currentChanged?.connect(() => {
        tokenSidebar.update();
      });
      editorTracker.currentChanged.connect(() => {
        tokenSidebar.update();
      });
      app.serviceManager.contents.fileChanged.connect((_, change) => {
        if (
          this._aiChatPath &&
          change.oldValue?.path === this._aiChatPath &&
          (change.type === 'rename' || change.type === 'delete')
        ) {
          this._aiChatPath = change.newValue?.path ?? null;
        }
      });
      app.commands.commandChanged.connect((_, args) => {
        if (args.type === 'added' || args.type === 'removed') {
          tokenSidebar.update();
        }
        if (
          (args.type === 'added' || args.type === 'removed') &&
          (args.id === JUPYTERLAB_CHAT_OPEN_WITH_MESSAGE_COMMAND ||
            args.id === JUPYTERNAUT_LITE_OPEN_SETTINGS_COMMAND)
        ) {
          void this._updateAskAILogEntryActionRegistration();
        }
      });
      // add to the launcher
      if (launcher && (settings.composite.showIconInLauncher as boolean)) {
        launcher.add({
          command: CommandIDs.createNewFile,
          category: 'Plugin Playground',
          rank: 1
        });
        launcher.add({
          command: CommandIDs.createNewFileWithAI,
          category: 'Plugin Playground',
          rank: 2
        });
        launcher.add({
          command: CommandIDs.takeTour,
          category: 'Plugin Playground',
          rank: 3
        });
      }

      const urls = settings.composite.urls as string[];
      for (const u of urls) {
        await this._getModule(u);
      }
      const plugins = settings.composite.plugins as string[];
      for (const t of plugins) {
        await this._loadPlugin(t, null);
      }
      await this._shareViaLinkController.loadSharedPluginFromUrl();
      await this._applyLayoutFromQuery();

      settings.changed.connect(updatedSettings => {
        this.settings = updatedSettings;
        this._updateSettings(requirejs, updatedSettings);
        tokenSidebar.update();
        for (const refresh of this._loadOnSaveToggleRefreshers) {
          refresh();
        }
      });

      this._setupLogsBadge();
      void this._updateAskAILogEntryActionRegistration();
    });
  }

  private _isGlobalLoadOnSaveEnabled(): boolean {
    return this.settings.get(LOAD_ON_SAVE_SETTING).composite === true;
  }

  private _isSupportedPluginSourceFile(path: string): boolean {
    return /\.(?:js|jsx|ts|tsx)$/i.test(path);
  }

  private _shouldLoadOnSave(normalizedPath: string): boolean {
    if (!this._isSupportedPluginSourceFile(normalizedPath)) {
      return false;
    }
    if (this._isGlobalLoadOnSaveEnabled()) {
      return true;
    }
    return this._loadOnSaveByFile.has(normalizedPath);
  }

  private _createLoadAsExtensionToolbarWidget(
    widget: IDocumentWidget<FileEditor>
  ): Widget {
    const runButton = new ToolbarButton({
      label: 'Run',
      icon: runTileIcon,
      tooltip:
        'Load the active editor file as an extension for plugin development',
      dataset: {
        command: CommandIDs.loadCurrentAsExtension
      },
      noFocusOnClick: true,
      onClick: () => {
        const normalizedPath = ContentUtils.normalizeContentsPath(
          widget.context.path
        );
        if (!this._isSupportedPluginSourceFile(normalizedPath)) {
          return;
        }
        if (this._sharedFileCueWidgetId === widget.id) {
          this._dismissSharedFileCue?.();
        }
        void this._queuePluginLoad(
          widget.context.model.toString(),
          widget.context.path
        );
      }
    });

    const refresh = () => {
      const normalizedPath = ContentUtils.normalizeContentsPath(
        widget.context.path
      );
      runButton.setHidden(!this._isSupportedPluginSourceFile(normalizedPath));
    };

    widget.context.pathChanged.connect(refresh);
    refresh();

    let isDisposed = false;
    const dispose = () => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      widget.context.pathChanged.disconnect(refresh);
    };

    runButton.disposed.connect(dispose);
    widget.disposed.connect(dispose);

    return runButton;
  }

  private _createLoadOnSaveToggleWidget(
    widget: IDocumentWidget<FileEditor>
  ): Widget {
    const toggleNode = document.createElement('span');
    toggleNode.className = 'jp-PluginPlayground-loadOnSaveToggle';
    const toggleButton = document.createElement('button');
    toggleButton.type = 'button';
    toggleButton.className =
      'jp-Button jp-mod-styled jp-mod-minimal jp-PluginPlayground-loadOnSaveToggleIconButton';
    toggleButton.setAttribute('aria-label', LOAD_ON_SAVE_CHECKBOX_LABEL);
    toggleButton.setAttribute('aria-pressed', 'false');
    const icon = loadOnSaveToggleIcon.element({
      tag: 'span',
      className: 'jp-PluginPlayground-loadOnSaveIcon'
    });
    toggleButton.append(icon);
    const labelButton = document.createElement('span');
    labelButton.className =
      'jp-Button jp-mod-styled jp-mod-minimal jp-PluginPlayground-loadOnSaveText';
    labelButton.textContent = LOAD_ON_SAVE_CHECKBOX_LABEL;
    toggleNode.append(toggleButton);
    toggleNode.append(labelButton);

    const toggleWidget = new Widget({ node: toggleNode });
    toggleWidget.addClass('jp-PluginPlayground-loadOnSaveWidget');

    let currentPath = ContentUtils.normalizeContentsPath(widget.context.path);
    const refresh = () => {
      currentPath = ContentUtils.normalizeContentsPath(widget.context.path);
      const isSupported = this._isSupportedPluginSourceFile(currentPath);
      if (this._isGlobalLoadOnSaveEnabled() || !isSupported) {
        const description = isSupported
          ? LOAD_ON_SAVE_ENABLED_DESCRIPTION
          : LOAD_ON_SAVE_DISABLED_DESCRIPTION;
        toggleButton.disabled = true;
        toggleButton.setAttribute('aria-pressed', 'false');
        toggleButton.setAttribute('aria-disabled', 'true');
        toggleNode.classList.add('jp-mod-disabled');
        toggleButton.title = description;
        labelButton.title = description;
        toggleWidget.hide();
        return;
      }
      toggleWidget.show();
      const isPressed = this._shouldLoadOnSave(currentPath);
      toggleButton.disabled = false;
      toggleButton.setAttribute('aria-pressed', String(isPressed));
      toggleButton.setAttribute('aria-disabled', 'false');
      toggleNode.classList.remove('jp-mod-disabled');
      toggleButton.title = LOAD_ON_SAVE_ENABLED_DESCRIPTION;
      labelButton.title = LOAD_ON_SAVE_ENABLED_DESCRIPTION;
    };

    const onToggleClicked = () => {
      if (this._isGlobalLoadOnSaveEnabled()) {
        return;
      }
      if (!this._isSupportedPluginSourceFile(currentPath)) {
        return;
      }
      if (this._loadOnSaveByFile.has(currentPath)) {
        this._loadOnSaveByFile.delete(currentPath);
      } else {
        this._loadOnSaveByFile.add(currentPath);
      }
      for (const refreshState of this._loadOnSaveToggleRefreshers) {
        refreshState();
      }
    };

    const onPathChanged = (
      _context: DocumentRegistry.Context,
      newPath: string
    ) => {
      const newNormalizedPath = ContentUtils.normalizeContentsPath(newPath);
      if (newNormalizedPath !== currentPath) {
        if (
          this._loadOnSaveByFile.has(currentPath) &&
          !this._loadOnSaveByFile.has(newNormalizedPath)
        ) {
          this._loadOnSaveByFile.add(newNormalizedPath);
        }
        this._loadOnSaveByFile.delete(currentPath);
      }
      currentPath = newNormalizedPath;
      refresh();
    };

    toggleButton.addEventListener('click', onToggleClicked);
    labelButton.addEventListener('click', onToggleClicked);
    widget.context.pathChanged.connect(onPathChanged);
    this._loadOnSaveToggleRefreshers.add(refresh);
    refresh();

    let isDisposed = false;
    const dispose = () => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      toggleButton.removeEventListener('click', onToggleClicked);
      labelButton.removeEventListener('click', onToggleClicked);
      widget.context.pathChanged.disconnect(onPathChanged);
      this._loadOnSaveToggleRefreshers.delete(refresh);
    };

    toggleWidget.disposed.connect(dispose);
    widget.disposed.connect(dispose);

    return toggleWidget;
  }

  private _showSharedFileToolbarCue(
    widget: IDocumentWidget<FileEditor>,
    sourcePath: string
  ): void {
    this._dismissSharedFileCue?.();

    let isDisposed = false;
    let rafId: number | null = null;
    let hasShownFloatingHint = false;
    let remainingPositionRetries = 10;
    const normalizedSourcePath = ContentUtils.normalizeContentsPath(sourcePath);
    const loadToolbarItemSelector =
      '.jp-Toolbar > .jp-Toolbar-item[data-jp-item-name="load-as-extension"]';

    const queueHintPositionRefresh = () => {
      if (rafId !== null || isDisposed) {
        return;
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (isDisposed) {
          return;
        }
        const loadItemNode = widget.node.querySelector(
          loadToolbarItemSelector
        ) as HTMLElement | null;
        if (!loadItemNode) {
          if (!hasShownFloatingHint && remainingPositionRetries > 0) {
            remainingPositionRetries--;
            queueHintPositionRefresh();
          }
          return;
        }
        floatingHint.setPosition(
          loadItemNode.offsetLeft,
          loadItemNode.offsetTop + loadItemNode.offsetHeight + 3
        );
        if (!hasShownFloatingHint) {
          hasShownFloatingHint = true;
          floatingHint.show();
        }
      });
    };

    const disposeCue = () => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      widget.removeClass(URL_LOADED_EDITOR_HINT_CLASS);
      window.removeEventListener('resize', queueHintPositionRefresh);
      widget.context.pathChanged.disconnect(onPathChanged);
      widget.disposed.disconnect(disposeCue);
      if (this._sharedFileCueWidgetId === widget.id) {
        this._sharedFileCueWidgetId = null;
        this._dismissSharedFileCue = null;
      }
      floatingHint.dispose();
    };

    const floatingHint = createFloatingUrlLoadHint({
      parent: widget.node,
      title: URL_LOADED_EDITOR_HINT_TITLE,
      description: URL_LOADED_EDITOR_HINT_MESSAGE,
      closeAriaLabel: URL_LOADED_EDITOR_HINT_DISMISS_LABEL,
      onClose: disposeCue
    });

    widget.addClass(URL_LOADED_EDITOR_HINT_CLASS);
    queueHintPositionRefresh();
    window.addEventListener('resize', queueHintPositionRefresh);

    this._sharedFileCueWidgetId = widget.id;
    this._dismissSharedFileCue = disposeCue;
    const onPathChanged = (
      _context: DocumentRegistry.Context,
      newPath: string
    ) => {
      if (
        ContentUtils.normalizeContentsPath(newPath) !== normalizedSourcePath
      ) {
        disposeCue();
      }
    };
    widget.context.pathChanged.connect(onPathChanged);
    widget.disposed.connect(disposeCue);
  }

  private async _applyLayoutFromQuery(): Promise<void> {
    const querySelection =
      typeof window !== 'undefined'
        ? this._layoutHideSelectionFromUrl(window.location.href)
        : EMPTY_LAYOUT_HIDE_SELECTION;
    const hideSelection: ILayoutHideSelection = {
      hideAll: this._layoutHideFromInitialUrl.hideAll || querySelection.hideAll,
      hideMenu:
        this._layoutHideFromInitialUrl.hideMenu || querySelection.hideMenu,
      hideStatusBar:
        this._layoutHideFromInitialUrl.hideStatusBar ||
        querySelection.hideStatusBar
    };
    if (hideSelection.hideAll) {
      hideSelection.hideMenu = true;
      hideSelection.hideStatusBar = true;
    }

    if (
      !hideSelection.hideAll &&
      !hideSelection.hideMenu &&
      !hideSelection.hideStatusBar
    ) {
      return;
    }

    const runCommand = async (command: string, args?: any): Promise<void> => {
      if (!this.app.commands.hasCommand(command)) {
        return;
      }
      if (args !== undefined) {
        await this.app.commands.execute(command, args);
      } else {
        await this.app.commands.execute(command);
      }
    };

    const shell = this.app.shell as any;

    const hideArea = async (
      command: string,
      collapsedState: boolean | null
    ): Promise<void> => {
      if (collapsedState !== null) {
        if (!collapsedState) {
          await runCommand(command);
        }
        return;
      }
      await runCommand(command);
    };

    const hideMenu = async (
      ensureSingleDocumentMode: boolean
    ): Promise<void> => {
      if (ensureSingleDocumentMode) {
        await runCommand('application:set-mode', { mode: 'single-document' });
      }
      if (typeof shell.isTopInSimpleModeVisible === 'function') {
        if (shell.isTopInSimpleModeVisible()) {
          await runCommand('application:toggle-header');
        }
        return;
      }
      await runCommand('application:toggle-header');
    };

    const hideStatusBar = async (): Promise<void> => {
      try {
        if (!this.app.commands.isToggled('statusbar:toggle')) {
          return;
        }
        await runCommand('statusbar:toggle');
      } catch {
        return;
      }
    };

    if (!hideSelection.hideAll) {
      if (hideSelection.hideMenu) {
        await hideMenu(true);
      }
      if (hideSelection.hideStatusBar) {
        await hideStatusBar();
      }
      return;
    }

    await runCommand('application:set-mode', { mode: 'single-document' });
    if (typeof shell.collapseLeft === 'function') {
      shell.collapseLeft();
    } else {
      await hideArea(
        'application:toggle-left-area',
        typeof shell.leftCollapsed === 'boolean' ? shell.leftCollapsed : null
      );
    }
    if (typeof shell.collapseRight === 'function') {
      shell.collapseRight();
    } else {
      await hideArea(
        'application:toggle-right-area',
        typeof shell.rightCollapsed === 'boolean' ? shell.rightCollapsed : null
      );
    }

    await hideMenu(false);
    await hideStatusBar();
  }

  private _layoutHideSelectionFromUrl(url: string): ILayoutHideSelection {
    const selection: ILayoutHideSelection = {
      hideAll: false,
      hideMenu: false,
      hideStatusBar: false
    };
    const applyParams = (params: URLSearchParams): void => {
      for (const hideValue of params.getAll(HIDE_QUERY_KEY)) {
        const values = hideValue.split(',');
        for (const rawValue of values) {
          const value = rawValue.trim().toLowerCase();
          if (value === HIDE_QUERY_VALUE_ALL) {
            selection.hideAll = true;
          } else if (value === HIDE_QUERY_VALUE_MENU) {
            selection.hideMenu = true;
          } else if (value === HIDE_QUERY_VALUE_STATUSBAR) {
            selection.hideStatusBar = true;
          }
        }
      }
    };

    try {
      const parsedUrl = new URL(url);
      applyParams(parsedUrl.searchParams);

      const trimmedHash = parsedUrl.hash.startsWith('#')
        ? parsedUrl.hash.slice(1)
        : parsedUrl.hash;
      if (trimmedHash) {
        const queryLike = trimmedHash.startsWith('?')
          ? trimmedHash.slice(1)
          : trimmedHash;
        if (queryLike.includes('=')) {
          applyParams(new URLSearchParams(queryLike));
        }
      }

      if (selection.hideAll) {
        selection.hideMenu = true;
        selection.hideStatusBar = true;
      }
      return selection;
    } catch {
      return EMPTY_LAYOUT_HIDE_SELECTION;
    }
  }

  private _queuePluginLoad(
    pluginSource: string,
    path: string,
    options: IPluginLoadQueueOptions = {}
  ): Promise<IPluginLoadResult> {
    const shouldNotify = options.notifyResult ?? true;
    const normalizedPath = ContentUtils.normalizeContentsPath(path);
    const previous = this._inFlightLoads.get(normalizedPath);
    const next = previous
      ? previous
          .catch(() => {
            /* swallow previous load error to continue queue */
          })
          .then(() => this._loadPlugin(pluginSource, path))
      : this._loadPlugin(pluginSource, path);
    const notifiedNext = next.then(result => {
      if (result.ok) {
        this._profile.approvePlugin(normalizedPath, pluginSource);
      }
      if (shouldNotify) {
        this._notifyPluginLoadResult(result, normalizedPath);
      }
      console.debug(
        `[plugin-playground] load-as-extension completed path=${normalizedPath} status=${result.status} ok=${result.ok}`
      );
      return result;
    });

    const guardedNext = notifiedNext.finally(() => {
      if (this._inFlightLoads.get(normalizedPath) === guardedNext) {
        this._inFlightLoads.delete(normalizedPath);
      }
    });

    this._inFlightLoads.set(normalizedPath, guardedNext);
    return guardedNext;
  }

  private async _loadPluginFromPath(path: string): Promise<IPluginLoadResult> {
    const normalizedPath = ContentUtils.normalizeContentsPath(path.trim());
    const source = await ContentUtils.readContentsFileAsText(
      this.app.serviceManager,
      normalizedPath
    );
    if (source === null) {
      return {
        status: 'loading-failed',
        ok: false,
        path: normalizedPath,
        pluginIds: [],
        transpiled: null,
        message: `Could not read "${normalizedPath}".`
      };
    }
    return this._queuePluginLoad(source, normalizedPath);
  }

  /**
   * Load the approved startup plugins, then watch the profile for changes.
   */
  private async _startProfile(): Promise<void> {
    const profile = this._profile;
    if (!profile.isSupported) {
      return;
    }
    const status = await profile.refresh();
    const hasProfile =
      Object.keys(status.pending).length > 0 ||
      status.startupPlugins.length > 0;
    if (profile.isFailedStart && !hasProfile) {
      return;
    }
    profile.changed.connect((sender, status) => {
      this._notifyProfileStatus(status);
    });
    this._notifyProfileStatus(status);
    if (profile.isSafeMode) {
      return;
    }
    // A file can change after the refresh, thus the read sources are loaded.
    for (const [path, source] of profile.approvedStartupPlugins) {
      await this._queuePluginLoad(source, path, { notifyResult: false });
    }
    profile.completeStart();
  }

  /**
   * Show how to apply the profile. Notifications show 140 characters at most.
   */
  private _notifyProfileStatus(status: ProfileManager.IStatus): void {
    const profile = this._profile;
    const changed = status.unapproved
      .map(path => path.replace(/^_profile\//, ''))
      .join(', ');
    let message = '';
    let label = 'Reload';
    if (profile.isSafeMode) {
      message = changed
        ? `Safe mode. Before you leave it, check the profile files that changed: ${changed}`
        : 'Safe mode: the profile is not applied and the startup plugins are not loaded.';
      if (profile.isFailedStart) {
        message = `The last start did not complete. ${message}`;
      }
      label = 'Leave safe mode';
    } else if (changed) {
      message = `Check the profile files that changed, then apply them: ${changed}`;
      label = 'Apply and reload';
    } else if (status.reloadRequired) {
      message = 'The profile changed. Reload the page to apply it.';
    }

    const notice = this._profileNotice;
    const isShown = notice !== null && Notification.manager.has(notice.id);
    if (!message) {
      if (isShown) {
        Notification.dismiss(notice.id);
      }
      return;
    }
    if (isShown && notice.message === message) {
      return;
    }
    const actions = [
      {
        label,
        callback: () => {
          void profile.approveAndReload();
        }
      }
    ];
    if (isShown) {
      Notification.update({ id: notice.id, message, actions });
      notice.message = message;
    } else {
      const id = Notification.emit(
        message,
        profile.isSafeMode ? 'warning' : 'info',
        { autoClose: false, actions }
      );
      this._profileNotice = { id, message };
    }
  }

  private _notifyPluginLoadResult(
    result: IPluginLoadResult,
    normalizedPath: string
  ): void {
    if (!result.ok || result.status !== 'loaded' || !normalizedPath) {
      return;
    }
    const pluginCount = result.pluginIds.length;
    const pluginLabel = pluginCount === 1 ? 'plugin' : 'plugins';
    if (
      result.skippedAutoStartPluginIds &&
      result.skippedAutoStartPluginIds.length > 0
    ) {
      Notification.warning(
        `Loaded ${pluginCount} ${pluginLabel} from "${normalizedPath}", but skipped auto-start for ${result.skippedAutoStartPluginIds.join(
          ', '
        )}.`,
        {
          autoClose: 7000
        }
      );
      return;
    }

    Notification.success(
      `Loaded ${pluginCount} ${pluginLabel} from "${normalizedPath}".`,
      {
        autoClose: 3500
      }
    );
  }

  private async _exportAsExtension(
    activePath: string,
    activeSource?: string,
    format: ExportArchiveFormat = DEFAULT_EXPORT_ARCHIVE_FORMAT
  ): Promise<IPluginExportResult> {
    const normalizedActivePath = ContentUtils.normalizeContentsPath(activePath);
    if (!normalizedActivePath) {
      return {
        ok: false,
        archiveName: null,
        rootPath: null,
        fileCount: 0,
        message: 'Export path is empty.'
      };
    }

    try {
      const source =
        activeSource ??
        (await this._readSourceFileForExport(normalizedActivePath));
      const exportContext = await this._resolveExportContext(
        normalizedActivePath,
        source
      );
      if (exportContext.archiveEntries.length === 0) {
        const message = `No files were found in "${exportContext.rootPath}".`;
        Notification.warning(message, {
          autoClose: 5000
        });
        return {
          ok: false,
          archiveName: null,
          rootPath: exportContext.rootPath,
          fileCount: 0,
          message
        };
      }
      let archiveName = exportContext.archiveName;
      let archiveEntries = exportContext.archiveEntries;
      if (format === 'wheel') {
        const wheelArchive = await createPythonWheelArchive(
          exportContext.archiveEntries,
          exportContext.rootPath
        );
        archiveName = wheelArchive.filename;
        archiveEntries = wheelArchive.entries;
      }
      downloadArchive(archiveEntries, archiveName);
      const exportedFileCount = archiveEntries.length;
      const templateMessage = exportContext.usedTemplate
        ? ' A minimal extension-template scaffold was generated from the active file.'
        : '';

      Notification.success(
        `Downloaded "${archiveName}" with ` +
          `${exportedFileCount} file` +
          `${exportedFileCount === 1 ? '' : 's'} from ` +
          `"${exportContext.rootPath}".${templateMessage}`,
        {
          autoClose: 5000
        }
      );

      return {
        ok: true,
        archiveName,
        rootPath: exportContext.rootPath,
        fileCount: exportedFileCount
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Notification.error(`Extension export failed: ${message}`, {
        autoClose: false
      });
      return {
        ok: false,
        archiveName: null,
        rootPath: normalizedActivePath || null,
        fileCount: 0,
        message
      };
    }
  }

  private async _readSourceFileForExport(path: string): Promise<string> {
    const source = await ContentUtils.readContentsFileAsText(
      this.app.serviceManager,
      path
    );
    if (source !== null) {
      return source;
    }

    const fileModel = await ContentUtils.getFileModel(
      this.app.serviceManager,
      path
    );
    if (!fileModel) {
      throw new Error(`Could not read file "${path}".`);
    }

    throw new Error(
      `Could not export file "${path}" because it is not readable as text.`
    );
  }

  private async _resolveExportContext(
    activePath: string,
    activeSource: string
  ): Promise<IResolvedExportContext> {
    const rootPath = await this._inferExportRoot(activePath);
    if (rootPath !== null) {
      const overrides = new Map<string, Uint8Array>([
        [
          ContentUtils.normalizeContentsPath(activePath),
          new TextEncoder().encode(activeSource)
        ]
      ]);
      const archiveEntries = await this._collectArchiveEntries(
        rootPath,
        overrides
      );
      return {
        archiveName: `${PathExt.basename(rootPath) || 'plugin-extension'}.zip`,
        rootPath,
        archiveEntries,
        usedTemplate: false
      };
    }

    const templateArchive = createTemplateArchive(activePath, activeSource);
    return {
      archiveName: `${templateArchive.projectRoot}.zip`,
      rootPath: templateArchive.projectRoot,
      archiveEntries: templateArchive.entries,
      usedTemplate: true
    };
  }

  private async _inferExportRoot(path: string): Promise<string | null> {
    const normalizedPath = ContentUtils.normalizeContentsPath(path);
    const inferredRoot = this._inferRootFromSourcePath(normalizedPath);
    if (inferredRoot !== null) {
      const inferredRootDirectory = await ContentUtils.getDirectoryModel(
        this.app.serviceManager,
        inferredRoot
      );
      if (inferredRootDirectory) {
        return ContentUtils.normalizeContentsPath(inferredRootDirectory.path);
      }
    }

    const sourceDirectory = ContentUtils.normalizeContentsPath(
      PathExt.dirname(normalizedPath)
    ).replace(/^\.$/, '');
    if (!sourceDirectory) {
      return null;
    }

    const detectedRoot = await this._findExtensionRoot(sourceDirectory);
    if (detectedRoot !== null) {
      return detectedRoot;
    }

    const sourceDirectoryModel = await ContentUtils.getDirectoryModel(
      this.app.serviceManager,
      sourceDirectory
    );
    if (!sourceDirectoryModel) {
      throw new Error(`Could not access folder "${sourceDirectory}".`);
    }

    return (
      ContentUtils.normalizeContentsPath(sourceDirectoryModel.path) ||
      sourceDirectory
    );
  }

  private _inferRootFromSourcePath(path: string): string | null {
    const segments = ContentUtils.normalizeContentsPath(path).split('/');
    const srcIndex = segments.indexOf('src');
    if (srcIndex < 0) {
      return null;
    }
    if (srcIndex === 0) {
      return '';
    }
    return segments.slice(0, srcIndex).join('/');
  }

  private async _collectArchiveEntries(
    rootPath: string,
    overrides: ReadonlyMap<string, Uint8Array> = new Map()
  ): Promise<IArchiveEntry[]> {
    const normalizedRootPath = ContentUtils.normalizeContentsPath(rootPath);
    const archiveEntries: IArchiveEntry[] = [];
    await this._collectArchiveEntriesInDirectory(
      normalizedRootPath,
      normalizedRootPath,
      archiveEntries,
      overrides
    );
    return archiveEntries.sort((left, right) =>
      left.path.localeCompare(right.path)
    );
  }

  private async _collectArchiveEntriesInDirectory(
    rootPath: string,
    directoryPath: string,
    archiveEntries: IArchiveEntry[],
    overrides: ReadonlyMap<string, Uint8Array>
  ): Promise<void> {
    const { nestedDirectories, filePaths } =
      await this._collectArchiveDirectoryPaths(directoryPath);

    for (const nestedDirectory of nestedDirectories) {
      await this._collectArchiveEntriesInDirectory(
        rootPath,
        nestedDirectory,
        archiveEntries,
        overrides
      );
    }

    const fileEntries = await this._mapWithConcurrency(
      filePaths,
      ARCHIVE_FILE_READ_CONCURRENCY,
      async filePath =>
        this._createArchiveEntryForFile(rootPath, filePath, overrides)
    );
    for (const entry of fileEntries) {
      if (entry) {
        archiveEntries.push(entry);
      }
    }
  }

  private async _collectArchiveFilePaths(rootPath: string): Promise<string[]> {
    const normalizedRootPath = ContentUtils.normalizeContentsPath(rootPath);
    const filePaths: string[] = [];
    const pendingDirectories = [normalizedRootPath];

    while (pendingDirectories.length > 0) {
      const directoryPath = pendingDirectories.pop();
      if (!directoryPath) {
        continue;
      }

      const { nestedDirectories, filePaths: directFilePaths } =
        await this._collectArchiveDirectoryPaths(directoryPath);
      filePaths.push(...directFilePaths);
      pendingDirectories.push(...nestedDirectories);
    }

    return filePaths;
  }

  private async _collectArchiveDirectoryPaths(directoryPath: string): Promise<{
    nestedDirectories: string[];
    filePaths: string[];
  }> {
    const directory = await ContentUtils.getDirectoryModel(
      this.app.serviceManager,
      directoryPath
    );
    if (!directory) {
      throw new Error(`Could not read directory "${directoryPath}".`);
    }

    const nestedDirectories: string[] = [];
    const filePaths: string[] = [];

    for (const item of directory.content) {
      if (
        item.type !== 'directory' &&
        item.type !== 'file' &&
        item.type !== 'notebook'
      ) {
        continue;
      }
      if (
        item.type === 'directory' &&
        this._shouldSkipArchiveDirectory(item.name)
      ) {
        continue;
      }

      const itemPath = ContentUtils.normalizeContentsPath(item.path);
      if (!itemPath) {
        continue;
      }

      if (item.type === 'directory') {
        nestedDirectories.push(itemPath);
      } else {
        filePaths.push(itemPath);
      }
    }

    return { nestedDirectories, filePaths };
  }

  private async _createArchiveEntryForFile(
    rootPath: string,
    filePath: string,
    overrides: ReadonlyMap<string, Uint8Array>
  ): Promise<IArchiveEntry | null> {
    const overrideBytes = overrides.get(filePath);
    let fileBytes = overrideBytes ?? null;

    if (!fileBytes) {
      const fileModel = await ContentUtils.getFileModel(
        this.app.serviceManager,
        filePath
      );
      if (!fileModel) {
        throw new Error(`Could not read file "${filePath}".`);
      }
      fileBytes = ContentUtils.fileModelToBytes(fileModel);
      if (!fileBytes) {
        throw new Error(
          `Could not export file "${filePath}" because it is not readable as text or bytes.`
        );
      }
    }

    const relativePath = this._relativePath(rootPath, filePath);
    if (!relativePath) {
      return null;
    }

    return {
      path: relativePath,
      data: fileBytes
    };
  }

  private _relativePath(rootPath: string, path: string): string {
    const normalizedRootPath = ContentUtils.normalizeContentsPath(
      rootPath
    ).replace(/\/+$/g, '');
    const normalizedPath = ContentUtils.normalizeContentsPath(path);
    if (!normalizedRootPath) {
      return normalizedPath;
    }

    const normalizedRelativePath = ContentUtils.normalizeContentsPath(
      PathExt.relative(normalizedRootPath, normalizedPath)
    );
    if (
      normalizedRelativePath === '..' ||
      normalizedRelativePath.startsWith('../')
    ) {
      return normalizedPath;
    }
    return normalizedRelativePath;
  }

  private async _findExtensionRoot(
    startDirectory: string
  ): Promise<string | null> {
    let current = ContentUtils.normalizeContentsPath(startDirectory).replace(
      /\/+$/g,
      ''
    );
    while (true) {
      const packageJsonPath = this._joinPath(current, 'package.json');
      const packageJson = await ContentUtils.getFileModel(
        this.app.serviceManager,
        packageJsonPath
      );
      if (packageJson) {
        return current;
      }
      if (!current) {
        return null;
      }
      const parent = ContentUtils.normalizeContentsPath(
        PathExt.dirname(current)
      ).replace(/^\.$/, '');
      if (parent === current) {
        return null;
      }
      current = parent;
    }
  }

  private async _mapWithConcurrency<T, R>(
    items: ReadonlyArray<T>,
    concurrency: number,
    mapper: (item: T) => Promise<R>
  ): Promise<R[]> {
    if (items.length === 0) {
      return [];
    }

    const results = new Array<R>(items.length);
    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    let nextIndex = 0;

    const workers = Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await mapper(items[index]);
      }
    });

    await Promise.all(workers);
    return results;
  }

  private _shouldSkipArchiveDirectory(name: string): boolean {
    return ARCHIVE_EXCLUDED_DIRECTORIES.has(name);
  }

  private _updateSettings(
    requirejs: IRequireJS,
    settings: ISettingRegistry.ISettings
  ) {
    const baseURL = settings.composite.requirejsCDN as string;
    requirejs.require.config({
      baseUrl: baseURL
    });

    const composite = settings.composite as Record<string, unknown>;
    const rawCommandInsertMode = this._stringValue(
      composite[COMMAND_INSERT_DEFAULT_MODE_SETTING]
    );
    this._commandInsertMode =
      rawCommandInsertMode === 'ai' ? 'ai' : DEFAULT_COMMAND_INSERT_MODE;
    this._shareViaLinkController.setSettings(settings);
    this._shareViaLinkController.updateSettingsComposite(composite);
  }

  private _getTokenRecords(): ReadonlyArray<TokenSidebar.ITokenRecord> {
    if (this._tokenMap.size === 0) {
      try {
        this._populateTokenMap();
      } catch (error) {
        console.warn(
          'Failed to discover token names for listing extension points',
          error
        );
      }
    }
    return Array.from(this._tokenMap.keys())
      .sort((left, right) => left.localeCompare(right))
      .map(name => ({
        name,
        description: this._tokenDescriptionMap.get(name) ?? ''
      }));
  }

  private async _loadPlugin(
    code: string,
    path: string | null
  ): Promise<IPluginLoadResult> {
    if (this._tokenMap.size === 0) {
      try {
        this._populateTokenMap();
      } catch (error) {
        console.warn(
          'Failed to discover token names while loading plugin',
          error
        );
      }
    }
    const importResolver = new ImportResolver({
      loadKnownModule: loadKnownModule,
      tokenMap: this._tokenMap,
      requirejs: this.requirejs,
      settings: this.settings,
      serviceManager: this.app.serviceManager,
      basePath: path
    });

    const pluginLoader = new PluginLoader({
      transpiler: new PluginTranspiler({
        compilerOptions: {
          target: ts.ScriptTarget.ES2017,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true
        }
      }),
      importFunction: importResolver.resolve.bind(importResolver),
      tokenMap: this._tokenMap,
      serviceManager: this.app.serviceManager,
      requirejs: this.requirejs
    });
    importResolver.dynamicLoader = pluginLoader.loadFile.bind(pluginLoader);

    let result: PluginLoader.IResult;
    try {
      result = await pluginLoader.load(code, path);
    } catch (error) {
      importResolver.rollbackLocalStyleMutations();
      if (error instanceof PluginLoadingError) {
        const internalError = error.error;
        showDialog({
          title: `Plugin loading failed: ${internalError.message}`,
          body: formatErrorWithResult(error, error.partialResult)
        });
        return {
          status: 'loading-failed',
          ok: false,
          path,
          pluginIds: [],
          transpiled: null,
          message: internalError.message
        };
      }

      const message = error instanceof Error ? error.message : String(error);
      showErrorMessage('Plugin loading failed', message);
      return {
        status: 'loading-failed',
        ok: false,
        path,
        pluginIds: [],
        transpiled: null,
        message
      };
    }

    const plugins = result.plugins.map(plugin =>
      this._ensureDeactivateSupport(plugin)
    );
    const pluginIds = plugins.map(plugin => plugin.id);
    const skippedAutoStartPluginIds: string[] = [];
    const loadedLocalStylePaths = importResolver.loadedLocalStylePaths;
    const newlyRegisteredPluginIds: string[] = [];
    const changedDynamicSettingPluginIds = new Set<string>();
    const previousDynamicSettingSchemas = new Map<
      string,
      ISettingRegistry.ISchema | undefined
    >();
    const previousSettingRegistryPlugins = new Map<
      string,
      ISettingRegistry.IPlugin | undefined
    >();
    const removedDynamicSettingStorageValues = new Map<
      string,
      { local: string | null; session: string | null }
    >();
    const removeDynamicSettingStorageValue = (storageKey: string): void => {
      if (removedDynamicSettingStorageValues.has(storageKey)) {
        return;
      }
      removedDynamicSettingStorageValues.set(
        storageKey,
        this._removeDynamicSettingStorageValue(storageKey)
      );
    };
    for (const plugin of plugins) {
      previousDynamicSettingSchemas.set(
        plugin.id,
        this._dynamicSettingPlugins.get(plugin.id)
      );
      previousSettingRegistryPlugins.set(
        plugin.id,
        this.settingRegistry.plugins[plugin.id]
      );
    }

    try {
      for (const declaredStylePath of result.declaredStylePaths) {
        if (!path) {
          continue;
        }
        const normalizedImportPath = ContentUtils.normalizeContentsPath(path);
        const normalizedDeclaredStylePath =
          ContentUtils.normalizeContentsPath(declaredStylePath);
        const importBaseDirectory = PathExt.dirname(normalizedImportPath);
        const relativeStylePath = PathExt.relative(
          importBaseDirectory,
          normalizedDeclaredStylePath
        );
        const styleModule = relativeStylePath.startsWith('.')
          ? relativeStylePath
          : `./${relativeStylePath}`;
        await importResolver.resolve(styleModule);
      }

      for (const plugin of plugins) {
        const schema = result.schemas[plugin.id];
        if (!schema) {
          const hadDynamicSettings = this._dynamicSettingPlugins.delete(
            plugin.id
          );
          const hadSettingsEntry =
            this.settingRegistry.plugins[plugin.id] !== undefined;
          if (hadDynamicSettings || hadSettingsEntry) {
            changedDynamicSettingPluginIds.add(plugin.id);
            delete this.settingRegistry.plugins[plugin.id];
            removeDynamicSettingStorageValue(
              `${DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX}${plugin.id}`
            );
            (
              this.settingRegistry.pluginChanged as Signal<
                ISettingRegistry,
                string
              >
            ).emit(plugin.id);
          }
          continue;
        }
        // TODO: this is mostly fine to get the menus and toolbars, but:
        // - transforms are not applied
        // - any refresh from the server might overwrite the data
        // - it is not a good long term solution in general
        const parsedSchema = JSON.parse(schema) as ISettingRegistry.ISchema;
        const dynamicSettingRaw = await this._resolveDynamicSettingRaw(
          plugin.id
        );
        let dynamicSettingPlugin: ISettingRegistry.IPlugin;
        try {
          dynamicSettingPlugin = this._createDynamicSettingPlugin(
            plugin.id,
            parsedSchema,
            dynamicSettingRaw
          );
        } catch (error) {
          if (dynamicSettingRaw === '{}') {
            throw error;
          }
          removeDynamicSettingStorageValue(
            `${DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX}${plugin.id}`
          );
          dynamicSettingPlugin = this._createDynamicSettingPlugin(
            plugin.id,
            parsedSchema,
            '{}'
          );
        }
        this._dynamicSettingPlugins.set(plugin.id, dynamicSettingPlugin.schema);
        this.settingRegistry.plugins[plugin.id] = dynamicSettingPlugin;
        changedDynamicSettingPluginIds.add(plugin.id);
        (
          this.settingRegistry.pluginChanged as Signal<ISettingRegistry, string>
        ).emit(plugin.id);
      }

      for (const plugin of plugins) {
        await this._deactivateAndDeregisterPlugin(plugin.id);
        this._loadedPluginRecords.delete(plugin.id);
        this.app.registerPlugin(plugin);
        newlyRegisteredPluginIds.push(plugin.id);
      }
      this._refreshExtensionPoints();
    } catch (error) {
      importResolver.rollbackLocalStyleMutations();
      for (let i = newlyRegisteredPluginIds.length - 1; i >= 0; i--) {
        try {
          await this._deactivateAndDeregisterPlugin(
            newlyRegisteredPluginIds[i]
          );
        } catch (cleanupError) {
          console.warn(
            `Failed to clean up partially registered plugin "${newlyRegisteredPluginIds[i]}"`,
            cleanupError
          );
        }
      }
      for (const pluginId of changedDynamicSettingPluginIds) {
        const previousSchema = previousDynamicSettingSchemas.get(pluginId);
        if (previousSchema === undefined) {
          this._dynamicSettingPlugins.delete(pluginId);
        } else {
          this._dynamicSettingPlugins.set(pluginId, previousSchema);
        }

        const previousPlugin = previousSettingRegistryPlugins.get(pluginId);
        if (previousPlugin === undefined) {
          delete this.settingRegistry.plugins[pluginId];
        } else {
          this.settingRegistry.plugins[pluginId] = previousPlugin;
        }
        (
          this.settingRegistry.pluginChanged as Signal<ISettingRegistry, string>
        ).emit(pluginId);
      }
      for (const [
        storageKey,
        removedValue
      ] of removedDynamicSettingStorageValues) {
        this._restoreDynamicSettingStorageValue(storageKey, removedValue);
      }
      const message = error instanceof Error ? error.message : String(error);
      showErrorMessage('Plugin loading failed', message);
      this._refreshLoadedPlugins();
      return {
        status: 'loading-failed',
        ok: false,
        path,
        pluginIds: [],
        transpiled: null,
        message
      };
    }

    importResolver.commitLocalStyleMutations();
    for (const plugin of plugins) {
      this._syncPluginLocalStyles(plugin.id, loadedLocalStylePaths);
    }
    this._syncDynamicSettingStorage();

    for (const plugin of plugins) {
      if (!plugin.autoStart) {
        continue;
      }
      const missingRequiredTokens = this._missingRequiredTokens(plugin);
      if (missingRequiredTokens.length > 0) {
        console.warn(
          `Skipping plugin ${
            plugin.id
          }: missing required services ${missingRequiredTokens.join(', ')}`
        );
        skippedAutoStartPluginIds.push(plugin.id);
        continue;
      }
      try {
        await this.app.activatePlugin(plugin.id);
        this._refreshExtensionPoints();
      } catch (error) {
        const normalizedError =
          error instanceof Error ? error : new Error(String(error));
        const message = normalizedError.message;
        const skippedAutoStartPluginIdsResult =
          skippedAutoStartPluginIds.length > 0
            ? skippedAutoStartPluginIds
            : undefined;
        showDialog({
          title: `Plugin autostart failed: ${message}`,
          body: formatErrorWithResult(normalizedError, result)
        });
        return {
          status: 'autostart-failed',
          ok: false,
          path,
          pluginIds,
          transpiled: result.transpiled,
          message,
          skippedAutoStartPluginIds: skippedAutoStartPluginIdsResult
        };
      }
    }

    const skippedAutoStartPluginIdsResult =
      skippedAutoStartPluginIds.length > 0
        ? skippedAutoStartPluginIds
        : undefined;
    this._recordLoadedPlugins(pluginIds, path);
    return {
      status: 'loaded',
      ok: true,
      path,
      pluginIds,
      transpiled: result.transpiled,
      skippedAutoStartPluginIds: skippedAutoStartPluginIdsResult
    };
  }

  private _installDynamicSettingsConnectorShim(): void {
    const connector = this.settingRegistry.connector as {
      fetch(id: string): Promise<ISettingRegistry.IPlugin>;
      list?(
        query?: 'ids'
      ): Promise<{ ids: string[]; values: ISettingRegistry.IPlugin[] }>;
      save(id: string, raw: string): Promise<void>;
      __pluginPlaygroundDynamicSettingsPatched__?: boolean;
    };
    if (connector.__pluginPlaygroundDynamicSettingsPatched__) {
      return;
    }
    connector.__pluginPlaygroundDynamicSettingsPatched__ = true;

    const originalFetch = connector.fetch.bind(connector);
    const originalList = connector.list?.bind(connector);
    const originalSave = connector.save.bind(connector);

    if (originalList) {
      connector.list = async (
        query?: 'ids'
      ): Promise<{ ids: string[]; values: ISettingRegistry.IPlugin[] }> => {
        const listed = await originalList(query);

        const ids = new Set(listed.ids ?? []);
        if (query === 'ids') {
          for (const pluginId of this._dynamicSettingPlugins.keys()) {
            ids.add(pluginId);
          }
          return {
            ids: [...ids],
            values: []
          };
        }

        const valuesById = new Map<string, ISettingRegistry.IPlugin>();
        for (const plugin of listed.values ?? []) {
          valuesById.set(plugin.id, plugin);
        }

        for (const [pluginId, schema] of this._dynamicSettingPlugins) {
          ids.add(pluginId);
          valuesById.set(pluginId, {
            id: pluginId,
            schema,
            raw: this._readDynamicSettingRaw(pluginId),
            data: {
              composite: {},
              user: {}
            },
            version: '0.0.0'
          });
        }

        return {
          ids: [...ids],
          values: [...valuesById.values()]
        };
      };
    }

    connector.fetch = async (
      pluginId: string
    ): Promise<ISettingRegistry.IPlugin> => {
      const schema = this._dynamicSettingPlugins.get(pluginId);
      if (!schema) {
        return originalFetch(pluginId);
      }

      try {
        const fetched = await originalFetch(pluginId);
        const normalizedFetched: ISettingRegistry.IPlugin = {
          ...fetched,
          id: pluginId,
          schema: fetched.schema ?? schema,
          raw:
            typeof fetched.raw === 'string'
              ? fetched.raw
              : this._readDynamicSettingRaw(pluginId),
          data: fetched.data ?? {
            composite: {},
            user: {}
          },
          version: fetched.version ?? '0.0.0'
        };
        this._writeStoredDynamicSetting(
          pluginId,
          normalizedFetched.raw,
          normalizedFetched.schema
        );
        return normalizedFetched;
      } catch {
        const storedSetting = this._readStoredDynamicSetting(pluginId);
        return {
          id: pluginId,
          schema,
          raw:
            typeof storedSetting?.raw === 'string' ? storedSetting.raw : '{}',
          data: {
            composite: {},
            user: {}
          },
          version: '0.0.0'
        };
      }
    };

    connector.save = async (pluginId: string, raw: string): Promise<void> => {
      if (!this._dynamicSettingPlugins.has(pluginId)) {
        await originalSave(pluginId, raw);
        return;
      }

      try {
        await originalSave(pluginId, raw);
        this._writeDynamicSettingRaw(pluginId, raw);
      } catch (error) {
        const saveErrorMessage =
          error instanceof Error ? error.message : String(error);
        const savedToBrowserStorage = this._writeDynamicSettingRaw(
          pluginId,
          raw
        );
        console.warn(
          `[plugin-playground] Failed to save dynamic settings for "${pluginId}" to server.`,
          error
        );
        if (!savedToBrowserStorage) {
          throw new Error(
            `Could not persist settings for "${pluginId}" because browser storage is unavailable and server save failed: ${saveErrorMessage}`
          );
        }
      }
    };
  }

  private _restoreDynamicSettingPluginsFromStorage(): void {
    for (const pluginId of this._readDynamicSettingPluginIdsFromStorage()) {
      if (this.settingRegistry.plugins[pluginId] !== undefined) {
        continue;
      }

      const storedSetting = this._readStoredDynamicSetting(pluginId);
      if (!storedSetting?.schema) {
        continue;
      }

      try {
        const dynamicSettingPlugin = this._createDynamicSettingPlugin(
          pluginId,
          storedSetting.schema,
          storedSetting.raw ?? '{}'
        );
        this._dynamicSettingPlugins.set(pluginId, dynamicSettingPlugin.schema);
        this.settingRegistry.plugins[pluginId] = dynamicSettingPlugin;
        (
          this.settingRegistry.pluginChanged as Signal<ISettingRegistry, string>
        ).emit(pluginId);
      } catch (error) {
        console.warn(
          `[plugin-playground] Failed to restore dynamic settings schema for "${pluginId}".`,
          error
        );
        this._removeDynamicSettingStorageValue(
          `${DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX}${pluginId}`
        );
      }
    }
  }

  private _createDynamicSettingPlugin(
    pluginId: string,
    schema: ISettingRegistry.ISchema,
    raw: string
  ): ISettingRegistry.IPlugin {
    const dynamicSettingPlugin: ISettingRegistry.IPlugin = {
      id: pluginId,
      schema,
      raw,
      data: {
        composite: {},
        user: {}
      },
      version: '0.0.0'
    };
    const validationErrors =
      this.settingRegistry.validator.validateData(dynamicSettingPlugin);
    if (validationErrors) {
      throw new Error(
        `Could not validate settings for "${pluginId}". ${validationErrors
          .map(error => `{${error.keyword}} ${error.message ?? ''}`)
          .join(' ')}`
      );
    }
    return dynamicSettingPlugin;
  }

  private _syncDynamicSettingStorage(): void {
    const storedPluginIds = this._readDynamicSettingPluginIdsFromStorage();
    for (const pluginId of storedPluginIds) {
      if (!this._dynamicSettingPlugins.has(pluginId)) {
        this._removeDynamicSettingStorageValue(
          `${DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX}${pluginId}`
        );
      }
    }

    for (const [pluginId, schema] of this._dynamicSettingPlugins) {
      this._writeStoredDynamicSetting(
        pluginId,
        this._readDynamicSettingRaw(pluginId),
        schema
      );
    }
  }

  private _readDynamicSettingPluginIdsFromStorage(): Set<string> {
    const pluginIds = new Set<string>();
    if (typeof window === 'undefined') {
      return pluginIds;
    }

    const collectPluginIds = (storage: Storage): void => {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key || !key.startsWith(DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX)) {
          continue;
        }
        pluginIds.add(key.slice(DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX.length));
      }
    };

    try {
      collectPluginIds(window.localStorage);
    } catch {
      // Local storage unavailable.
    }

    try {
      collectPluginIds(window.sessionStorage);
    } catch {
      // Session storage unavailable.
    }

    return pluginIds;
  }

  private _readStoredDynamicSetting(
    pluginId: string
  ): { raw?: string; schema?: ISettingRegistry.ISchema } | null {
    const storageKey = `${DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX}${pluginId}`;
    const storedValue = this._readDynamicSettingStorageValue(storageKey);
    if (storedValue === null) {
      return null;
    }

    try {
      const parsed = JSON.parse(storedValue) as {
        raw?: unknown;
        schema?: unknown;
      };
      if (
        parsed &&
        typeof parsed === 'object' &&
        ('raw' in parsed || 'schema' in parsed)
      ) {
        const raw = typeof parsed.raw === 'string' ? parsed.raw : undefined;
        const schema =
          parsed.schema && typeof parsed.schema === 'object'
            ? (parsed.schema as ISettingRegistry.ISchema)
            : undefined;
        return { raw, schema };
      }
    } catch {
      // Legacy storage format where raw settings were stored directly as text.
    }

    return {
      raw: storedValue
    };
  }

  private _writeStoredDynamicSetting(
    pluginId: string,
    raw: string,
    schema?: ISettingRegistry.ISchema
  ): boolean {
    const storageKey = `${DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX}${pluginId}`;
    const persisted = JSON.stringify({
      raw,
      schema
    });
    return this._writeDynamicSettingStorageValue(storageKey, persisted);
  }

  private _readDynamicSettingStorageValue(storageKey: string): string | null {
    if (typeof window === 'undefined') {
      return null;
    }

    try {
      const storedValue = window.localStorage.getItem(storageKey);
      if (storedValue !== null) {
        return storedValue;
      }
    } catch {
      // Continue to sessionStorage fallback.
    }

    try {
      const storedValue = window.sessionStorage.getItem(storageKey);
      if (storedValue !== null) {
        return storedValue;
      }
    } catch {
      // No browser storage available.
    }

    return null;
  }

  private _writeDynamicSettingStorageValue(
    storageKey: string,
    value: string
  ): boolean {
    if (typeof window === 'undefined') {
      return false;
    }

    try {
      window.localStorage.setItem(storageKey, value);
      return true;
    } catch {
      // Fall through to sessionStorage.
    }

    try {
      window.sessionStorage.setItem(storageKey, value);
      return true;
    } catch {
      // No browser storage available.
    }
    return false;
  }

  private _removeDynamicSettingStorageValue(storageKey: string): {
    local: string | null;
    session: string | null;
  } {
    let local: string | null = null;
    let session: string | null = null;
    if (typeof window === 'undefined') {
      return { local, session };
    }

    try {
      local = window.localStorage.getItem(storageKey);
      window.localStorage.removeItem(storageKey);
    } catch {
      // Keep trying the fallback storage.
    }

    try {
      session = window.sessionStorage.getItem(storageKey);
      window.sessionStorage.removeItem(storageKey);
    } catch {
      // Browser storage unavailable.
    }

    return { local, session };
  }

  private _restoreDynamicSettingStorageValue(
    storageKey: string,
    removedValue: { local: string | null; session: string | null }
  ): void {
    if (typeof window === 'undefined') {
      return;
    }

    if (removedValue.local !== null) {
      try {
        window.localStorage.setItem(storageKey, removedValue.local);
      } catch {
        // Keep trying the fallback storage.
      }
    }

    if (removedValue.session !== null) {
      try {
        window.sessionStorage.setItem(storageKey, removedValue.session);
      } catch {
        // Browser storage unavailable.
      }
    }
  }

  private _readDynamicSettingRaw(pluginId: string): string {
    const storedSetting = this._readStoredDynamicSetting(pluginId);
    return typeof storedSetting?.raw === 'string' ? storedSetting.raw : '{}';
  }

  private async _resolveDynamicSettingRaw(pluginId: string): Promise<string> {
    const connector = this.settingRegistry.connector as {
      fetch(id: string): Promise<ISettingRegistry.IPlugin>;
    };
    try {
      const fetched = await connector.fetch(pluginId);
      if (typeof fetched.raw === 'string') {
        this._writeDynamicSettingRaw(pluginId, fetched.raw);
        return fetched.raw;
      }
    } catch {
      // Keep default fallback when connector has no dynamic entry.
    }
    const storedSetting = this._readStoredDynamicSetting(pluginId);
    if (typeof storedSetting?.raw === 'string') {
      return storedSetting.raw;
    }
    return '{}';
  }

  private _writeDynamicSettingRaw(pluginId: string, raw: string): boolean {
    const schema =
      this._dynamicSettingPlugins.get(pluginId) ??
      this._readStoredDynamicSetting(pluginId)?.schema;
    return this._writeStoredDynamicSetting(pluginId, raw, schema);
  }

  private _refreshExtensionPoints(): void {
    try {
      this._populateTokenMap();
    } catch (error) {
      console.warn(
        'Failed to discover token names for the playground sidebar',
        error
      );
    }

    this._tokenSidebar?.update();
  }

  private _getLoadedPluginRecords(): ReadonlyArray<LoadedPluginsSidebar.ILoadedPluginRecord> {
    return Array.from(this._loadedPluginRecords.values())
      .filter(plugin => this.app.hasPlugin(plugin.id))
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  private _recordLoadedPlugins(
    pluginIds: ReadonlyArray<string>,
    path: string | null
  ): void {
    const sourcePath = path ? ContentUtils.normalizeContentsPath(path) : null;
    for (const pluginId of pluginIds) {
      this._loadedPluginRecords.set(pluginId, {
        id: pluginId,
        sourcePath
      });
    }
    this._refreshLoadedPlugins();
  }

  private _refreshLoadedPlugins(): void {
    this._loadedPluginsSidebar?.update();
  }

  private async _deactivateLoadedPlugin(pluginId: string): Promise<void> {
    await this._deactivateAndDeregisterPlugin(pluginId);
    this._removePluginLocalStyles(pluginId);
    this._removeDynamicSettingPlugin(pluginId);
    this._loadedPluginRecords.delete(pluginId);
    this._refreshExtensionPoints();
    this._refreshLoadedPlugins();
    Notification.success(`Deactivated "${pluginId}".`, {
      autoClose: 3500
    });
  }

  private _syncPluginLocalStyles(
    pluginId: string,
    nextPaths: ReadonlySet<string>
  ): void {
    const previousPaths = this._pluginLocalStylePaths.get(pluginId);
    if (previousPaths) {
      for (const previousPath of previousPaths) {
        if (nextPaths.has(previousPath)) {
          continue;
        }
        if (this._isStylePathUsedByOtherPlugins(previousPath, pluginId)) {
          continue;
        }
        ImportResolver.removeLocalStyles([previousPath]);
      }
    }

    if (nextPaths.size === 0) {
      this._pluginLocalStylePaths.delete(pluginId);
      return;
    }
    this._pluginLocalStylePaths.set(pluginId, new Set(nextPaths));
  }

  private _isStylePathUsedByOtherPlugins(
    stylePath: string,
    excludedPluginId: string
  ): boolean {
    for (const [pluginId, paths] of this._pluginLocalStylePaths) {
      if (pluginId === excludedPluginId) {
        continue;
      }
      if (paths.has(stylePath)) {
        return true;
      }
    }
    return false;
  }

  private _removePluginLocalStyles(pluginId: string): void {
    const previousPaths = this._pluginLocalStylePaths.get(pluginId);
    if (!previousPaths) {
      return;
    }
    for (const previousPath of previousPaths) {
      if (this._isStylePathUsedByOtherPlugins(previousPath, pluginId)) {
        continue;
      }
      ImportResolver.removeLocalStyles([previousPath]);
    }
    this._pluginLocalStylePaths.delete(pluginId);
  }

  private _removeDynamicSettingPlugin(pluginId: string): void {
    if (!this._dynamicSettingPlugins.delete(pluginId)) {
      return;
    }
    delete this.settingRegistry.plugins[pluginId];
    this._removeDynamicSettingStorageValue(
      `${DYNAMIC_SETTINGS_STORAGE_KEY_PREFIX}${pluginId}`
    );
    (
      this.settingRegistry.pluginChanged as Signal<ISettingRegistry, string>
    ).emit(pluginId);
  }

  public async registerKnownModule(known: IKnownModule): Promise<void> {
    registerKnownModule(known);
    this._tokenSidebar?.update();
  }

  private _openPlaygroundSidebar(): void {
    if (!this._playgroundSidebar) {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(NOTEBOOK_TREE_OPEN_SIDEBAR_KEY, '1');
      }
      return;
    }

    this.app.shell.activateById(this._playgroundSidebar.id);
    (this._playgroundSidebar.content as AccordionPanel).expand(0);
  }

  private _expandPlaygroundSidebarSections(): void {
    if (!this._playgroundSidebar) {
      return;
    }
    const content = this._playgroundSidebar.content;
    if (content instanceof AccordionPanel) {
      for (let index = 0; index < content.widgets.length; index++) {
        content.expand(index);
      }
    }
  }

  private async _preparePluginPlaygroundTourContext(
    args: ReadonlyPartialJSONObject
  ): Promise<void> {
    const hasActiveEditor =
      this.editorTracker.currentWidget !== null &&
      this.editorTracker.currentWidget === this.app.shell.currentWidget;

    if (!hasActiveEditor) {
      await this.app.commands.execute(CommandIDs.createNewFile, args);
    }

    this._openPlaygroundSidebar();
    this._expandPlaygroundSidebarSections();
  }

  private _openPackagesReference(): void {
    if (!this._tokenSidebar) {
      return;
    }

    this._tokenSidebar.showPackagesView();
    this._openPlaygroundSidebar();
  }

  private _openDocumentationLink(
    url: string,
    moduleName: string,
    openInBrowserTab: boolean
  ): void {
    const safeUrl = ContentUtils.normalizeExternalUrl(url);
    if (!safeUrl) {
      void showDialog({
        title: 'Invalid documentation URL',
        body: `Could not open docs for "${moduleName}" because the URL is invalid.`,
        buttons: [Dialog.okButton()]
      });
      return;
    }

    if (openInBrowserTab) {
      ContentUtils.openExternalLink(safeUrl);
      return;
    }

    const existingWidget = this._documentationWidgets.get(safeUrl);
    if (existingWidget && !existingWidget.isDisposed) {
      this.app.shell.activateById(existingWidget.id);
      return;
    }

    const iframe = new IFrame({
      sandbox: ['allow-scripts', 'allow-popups']
    });
    iframe.url = safeUrl;

    const widget = new MainAreaWidget({ content: iframe });
    widget.id = `jp-plugin-package-doc-${this._documentationWidgetId}`;
    this._documentationWidgetId += 1;
    widget.title.label = `${moduleName} Docs`;
    widget.title.caption = safeUrl;
    widget.title.closable = true;
    widget.disposed.connect(() => {
      if (this._documentationWidgets.get(safeUrl) === widget) {
        this._documentationWidgets.delete(safeUrl);
      }
    });

    this._documentationWidgets.set(safeUrl, widget);
    this.app.shell.add(widget, 'main');
    this.app.shell.activateById(widget.id);
  }

  private _missingRequiredTokens(
    plugin: IPlugin<JupyterFrontEnd, unknown>
  ): string[] {
    try {
      this._populateTokenMap();
    } catch {
      return (plugin.requires ?? []).map(token => token.name);
    }

    return (plugin.requires ?? [])
      .filter(token => !this._tokenMap.has(token.name))
      .map(token => token.name);
  }

  private _ensureDeactivateSupport(
    plugin: IPlugin<JupyterFrontEnd, unknown>
  ): IPlugin<JupyterFrontEnd, unknown> {
    const noopDisposable = {
      dispose(): void {
        // no-op
      }
    };
    const trackedCommandDisposables = new Map<
      string,
      { dispose: () => void }
    >();
    const disposeTrackedCommands = (): void => {
      for (const [id, disposable] of trackedCommandDisposables) {
        try {
          disposable.dispose();
        } catch (error) {
          console.warn(`Failed to dispose plugin command "${id}"`, error);
        }
      }
      trackedCommandDisposables.clear();
    };
    let activationNonce = 0;
    let isDeactivated = false;
    const originalActivate = plugin.activate;
    const originalDeactivate = plugin.deactivate;

    plugin.activate = async (app: JupyterFrontEnd, ...services: unknown[]) => {
      activationNonce += 1;
      const currentActivationNonce = activationNonce;
      isDeactivated = false;

      const proxyCommands = Object.create(app.commands) as typeof app.commands;
      const addCommand = app.commands.addCommand.bind(app.commands);
      proxyCommands.addCommand = ((id, options) => {
        if (isDeactivated || currentActivationNonce !== activationNonce) {
          return noopDisposable;
        }

        if (app.commands.hasCommand(id)) {
          const existingDisposable = trackedCommandDisposables.get(id);
          if (existingDisposable) {
            try {
              existingDisposable.dispose();
            } catch (error) {
              console.warn(`Failed to dispose stale command "${id}"`, error);
            } finally {
              trackedCommandDisposables.delete(id);
            }
          } else {
            console.warn(
              `Skipping duplicate command "${id}" from "${plugin.id}" because it is already registered by another source.`
            );
            return noopDisposable;
          }
        }

        const disposable = addCommand(id, options);
        trackedCommandDisposables.set(id, disposable);
        return {
          dispose: () => {
            trackedCommandDisposables.delete(id);
            disposable.dispose();
          }
        };
      }) as typeof app.commands.addCommand;

      const proxyApp = Object.create(app) as JupyterFrontEnd;
      (
        proxyApp as JupyterFrontEnd & {
          commands: typeof app.commands;
        }
      ).commands = proxyCommands;

      try {
        return await originalActivate(proxyApp, ...services);
      } catch (error) {
        isDeactivated = true;
        activationNonce += 1;
        disposeTrackedCommands();
        throw error;
      }
    };

    plugin.deactivate = async (
      app: JupyterFrontEnd,
      ...services: unknown[]
    ) => {
      isDeactivated = true;
      activationNonce += 1;
      try {
        if (originalDeactivate) {
          await originalDeactivate(app, ...services);
        }
      } finally {
        disposeTrackedCommands();
      }
    };

    return plugin;
  }

  private async _deactivateAndDeregisterPlugin(
    pluginId: string
  ): Promise<void> {
    if (!this.app.hasPlugin(pluginId)) {
      return;
    }

    if (this.app.isPluginActivated(pluginId)) {
      try {
        await this.app.deactivatePlugin(pluginId);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unknown deactivation error';
        await showDialog({
          title: 'Plugin deactivation failed',
          body:
            `Could not deactivate "${pluginId}" before reload. ` +
            'Falling back to forced reload. Add `deactivate()` to the plugin ' +
            'and dependent plugins for clean reruns. ' +
            message,
          buttons: [Dialog.okButton()]
        });
      }
    }

    if (this.app.hasPlugin(pluginId)) {
      this.app.deregisterPlugin(pluginId, true);
    }
  }

  private async _getModule(url: string) {
    const response = await fetch(url);
    const jsBody = await response.text();
    this._loadPlugin(jsBody, null);
  }

  private async _openExtensionExample(examplePath: string): Promise<void> {
    await this._openExampleFile(examplePath);
  }

  private async _openExtensionExampleReadme(readmePath: string): Promise<void> {
    if (this.app.commands.hasCommand('markdownviewer:open')) {
      await this.app.commands.execute('markdownviewer:open', {
        path: readmePath
      });
      return;
    }

    await this._openExampleFile(readmePath);
  }

  private async _openExampleFile(path: string): Promise<void> {
    await this.app.commands.execute('docmanager:open', {
      path: ContentUtils.normalizeContentsPath(path),
      factory: 'Editor'
    });
  }

  private async _discoverExtensionExamples(): Promise<
    ReadonlyArray<ExampleSidebar.IExampleRecord>
  > {
    const rootDirectory = await ContentUtils.getDirectoryModel(
      this.app.serviceManager,
      EXTENSION_EXAMPLES_ROOT
    );
    if (!rootDirectory) {
      return [];
    }
    const rootPath =
      ContentUtils.normalizeContentsPath(rootDirectory.path) ||
      EXTENSION_EXAMPLES_ROOT;

    const discovered: ExampleSidebar.IExampleRecord[] = [];
    for (const item of rootDirectory.content) {
      if (item.type !== 'directory' || item.name.startsWith('.')) {
        continue;
      }
      const exampleDirectory = this._joinPath(rootPath, item.name);
      const entrypoint = await this._findExampleEntrypoint(exampleDirectory);
      if (!entrypoint) {
        continue;
      }
      const description = await this._readExampleDescription(exampleDirectory);
      discovered.push({
        name: item.name,
        path: entrypoint,
        readmePath: ContentUtils.normalizeContentsPath(
          this._joinPath(exampleDirectory, 'README.md')
        ),
        description
      });
    }

    return discovered.sort((left, right) =>
      left.name.localeCompare(right.name)
    );
  }

  private async _findExampleEntrypoint(
    directoryPath: string
  ): Promise<string | null> {
    const srcDirectory = await ContentUtils.getDirectoryModel(
      this.app.serviceManager,
      this._joinPath(directoryPath, 'src')
    );
    if (!srcDirectory) {
      return null;
    }
    const entrypoint = srcDirectory.content.find(
      (item: Contents.IModel) =>
        item.type === 'file' &&
        (item.name === 'index.ts' || item.name === 'index.js')
    );
    if (!entrypoint) {
      return null;
    }
    return ContentUtils.normalizeContentsPath(
      this._joinPath(srcDirectory.path, entrypoint.name)
    );
  }

  private async _readExampleDescription(
    directoryPath: string
  ): Promise<string> {
    const packageJsonPath = this._joinPath(directoryPath, 'package.json');
    const packageJson = await ContentUtils.getFileModel(
      this.app.serviceManager,
      packageJsonPath
    );
    if (!packageJson) {
      return this._fallbackExampleDescription;
    }
    const packageData = ContentUtils.fileModelToJsonObject(packageJson);

    if (packageData) {
      const description = this._stringValue(packageData.description);
      if (description) {
        return description;
      }
    }

    return this._fallbackExampleDescription;
  }

  private _joinPath(base: string, child: string): string {
    const normalizedBase = ContentUtils.normalizeContentsPath(base).replace(
      /\/+$/g,
      ''
    );
    const normalizedChild = ContentUtils.normalizeContentsPath(child);
    return PathExt.join(normalizedBase, normalizedChild);
  }

  private _populateTokenMap(): void {
    const app = this.app as unknown as IPrivateServiceStore;
    this._tokenMap.clear();
    this._tokenDescriptionMap.clear();

    const tokenMaps: Array<Map<Token<string>, string> | undefined> = [
      // Lumino 1.x
      app._serviceMap,
      // Some Lumino 2.x builds
      app._services,
      app._delegate?._serviceMap,
      app._delegate?._services,
      // Lumino 2.x plugin registry (JupyterLab 4.x)
      app.pluginRegistry?._services,
      app._delegate?.pluginRegistry?._services
    ];
    const pluginMaps = [
      app.pluginRegistry?._plugins,
      app._delegate?.pluginRegistry?._plugins
    ];
    const pluginDescriptions = new Map<string, string>();
    for (const pluginMap of pluginMaps) {
      if (!pluginMap) {
        continue;
      }
      for (const [pluginId, pluginData] of pluginMap.entries()) {
        const description =
          this._stringValue(pluginData.description) ||
          this._stringValue(pluginData.plugin?.description);
        if (description) {
          pluginDescriptions.set(pluginId, description);
        }
      }
    }

    for (const tokenMap of tokenMaps) {
      if (!tokenMap) {
        continue;
      }
      for (const [token, pluginId] of tokenMap.entries()) {
        this._setToken(token, pluginDescriptions.get(pluginId) ?? '');
      }
    }

    if (this._tokenMap.size === 0) {
      for (const pluginMap of pluginMaps) {
        if (!pluginMap) {
          continue;
        }
        for (const [pluginId, pluginData] of pluginMap.entries()) {
          const pluginDescription =
            pluginDescriptions.get(pluginId) ||
            this._stringValue(pluginData.description) ||
            this._stringValue(pluginData.plugin?.description);
          if (pluginData.provides) {
            this._setToken(pluginData.provides, pluginDescription);
          }
          for (const token of pluginData.requires ?? []) {
            this._setToken(token, pluginDescription);
          }
          for (const token of pluginData.optional ?? []) {
            this._setToken(token, pluginDescription);
          }
        }
      }
    }

    // Widget registry does not follow convention of importName:tokenName
    const widgetRegistryToken = this._tokenMap.get(
      'jupyter.extensions.jupyterWidgetRegistry'
    );
    if (widgetRegistryToken) {
      this._tokenMap.set(
        '@jupyter-widgets/base:IJupyterWidgetRegistry',
        widgetRegistryToken
      );
      const widgetRegistryDescription =
        this._tokenDescriptionMap.get(
          'jupyter.extensions.jupyterWidgetRegistry'
        ) ?? '';
      if (widgetRegistryDescription) {
        this._tokenDescriptionMap.set(
          '@jupyter-widgets/base:IJupyterWidgetRegistry',
          widgetRegistryDescription
        );
      }
    }
  }

  private _setToken(token: Token<string>, fallbackDescription: string): void {
    this._tokenMap.set(token.name, token);
    const tokenDescription = this._stringValue(
      (token as Token<string> & { description?: unknown }).description
    );
    const description = tokenDescription || fallbackDescription;
    if (description) {
      this._tokenDescriptionMap.set(token.name, description);
    }
  }

  private _stringValue(description: unknown): string {
    if (typeof description !== 'string') {
      return '';
    }
    return description.trim();
  }

  private async _insertTokenImport(tokenName: string): Promise<void> {
    const tokenReference = parseTokenReference(tokenName);
    if (!tokenReference) {
      await showDialog({
        title: 'Cannot generate import statement',
        body: `Token "${tokenName}" does not follow the package:token format.`,
        buttons: [Dialog.okButton()]
      });
      return;
    }

    const activeEditor = await this._requireEditableEditor(
      'Open a text editor tab to insert an import statement.'
    );
    if (!activeEditor) {
      return;
    }

    const { editorWidget, sourceModel } = activeEditor;

    const source = sourceModel.sharedModel.getSource();
    const importResult = insertImportStatement(source, tokenReference);
    const dependencyResult = insertTokenDependency(
      importResult.source,
      tokenReference.tokenSymbol
    );
    const changedLines = Array.from(
      new Set([...importResult.changedLines, ...dependencyResult.changedLines])
    ).sort((left, right) => left - right);
    if (dependencyResult.source !== source) {
      sourceModel.sharedModel.setSource(dependencyResult.source);
    }
    if (changedLines.length > 0) {
      window.requestAnimationFrame(() => {
        ContentUtils.highlightEditorLines(
          editorWidget.content.editor,
          changedLines
        );
      });
    }
  }

  private _canInsertImport(tokenName: string): boolean {
    if (!parseTokenReference(tokenName)) {
      return false;
    }
    return this._hasEditableEditor();
  }

  private async _insertCommandExecution(
    commandId: string,
    mode: CommandInsertMode
  ): Promise<void> {
    await this._setCommandInsertMode(mode);

    const activeEditor = await this._requireEditableEditor(
      'Open a text editor tab to insert command execution.'
    );
    if (!activeEditor) {
      return;
    }

    if (mode === 'insert') {
      this._insertCommandExecutionAtCursor(activeEditor, commandId);
      return;
    }

    const source = activeEditor.sourceModel.sharedModel.getSource();
    const appVariableName = findPluginActivateAppParameterName(source);
    const suggestedSnippet = this._commandExecutionSnippet(
      commandId,
      appVariableName ?? 'app'
    );

    try {
      await this._promptAIToInsertCommand({
        activeEditor,
        commandId,
        suggestedSnippet,
        appVariableName
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('Failed to prefill AI chat prompt for insertion.', error);
      const aiErrorCode = error instanceof AIChatError ? error.code : null;
      const warningMessage =
        aiErrorCode === 'provider-setup-required' ||
        aiErrorCode === 'install-unavailable'
          ? message
          : `Could not prefill AI insertion prompt for "${commandId}": ${message}`;
      Notification.warning(warningMessage, {
        autoClose: 5000
      });
    }
  }

  private async _setCommandInsertMode(mode: CommandInsertMode): Promise<void> {
    if (this._commandInsertMode === mode) {
      return;
    }
    this._commandInsertMode = mode;
    this._tokenSidebar?.update();
    try {
      await this.settings.set(COMMAND_INSERT_DEFAULT_MODE_SETTING, mode);
    } catch (error) {
      console.warn(
        `Failed to persist "${COMMAND_INSERT_DEFAULT_MODE_SETTING}" setting.`,
        error
      );
    }
  }

  private _insertCommandExecutionAtCursor(
    activeEditor: {
      editorWidget: IDocumentWidget<FileEditor>;
      sourceModel: NonNullable<FileEditor['model']>;
    },
    commandId: string
  ): void {
    const { editorWidget, sourceModel } = activeEditor;
    const editor = editorWidget.content.editor;
    const originalCursorPosition = editor.getCursorPosition();
    const originalInsertionOffset = editor.getOffsetAt(originalCursorPosition);
    const originalSource = sourceModel.sharedModel.getSource();
    let cursorMarker = '__plugin_playground_cursor_marker__';
    while (originalSource.includes(cursorMarker)) {
      cursorMarker = `${cursorMarker}_`;
    }
    const sourceWithCursorMarker = `${originalSource.slice(
      0,
      originalInsertionOffset
    )}${cursorMarker}${originalSource.slice(originalInsertionOffset)}`;

    const activateAppContext = ensurePluginActivateAppContext(
      sourceWithCursorMarker
    );
    const markerOffset = activateAppContext.source.indexOf(cursorMarker);
    const sourceWithoutMarker =
      markerOffset === -1
        ? activateAppContext.source
        : `${activateAppContext.source.slice(
            0,
            markerOffset
          )}${activateAppContext.source.slice(
            markerOffset + cursorMarker.length
          )}`;
    if (sourceWithoutMarker !== originalSource) {
      sourceModel.sharedModel.updateSource(
        0,
        originalSource.length,
        sourceWithoutMarker
      );
    }

    const insertionOffset =
      markerOffset === -1 ? originalInsertionOffset : markerOffset;
    const cursorPosition =
      editor.getPositionAt(insertionOffset) ?? editor.getCursorPosition();
    const insertText = this._commandExecutionSnippet(
      commandId,
      activateAppContext.appVariableName
    );

    editor.setSelection({
      start: cursorPosition,
      end: cursorPosition
    });
    if (editor.replaceSelection) {
      editor.replaceSelection(insertText);
    } else {
      sourceModel.sharedModel.updateSource(
        insertionOffset,
        insertionOffset,
        insertText
      );
      const fallbackCursorPosition = editor.getPositionAt(
        insertionOffset + insertText.length
      );
      if (fallbackCursorPosition) {
        editor.setCursorPosition(fallbackCursorPosition);
      }
    }

    const nextCursorPosition = editor.getCursorPosition();
    editor.revealPosition(nextCursorPosition);
    window.requestAnimationFrame(() => {
      ContentUtils.highlightEditorLines(editor, [nextCursorPosition.line]);
    });
    editor.focus();
  }

  private async _promptAIToInsertCommand(options: {
    commandId: string;
    activeEditor: {
      editorWidget: IDocumentWidget<FileEditor>;
      sourceModel: NonNullable<FileEditor['model']>;
    };
    suggestedSnippet: string;
    appVariableName: string | null;
  }): Promise<void> {
    const { editorWidget } = options.activeEditor;
    const commandArguments = await getCommandArgumentDocumentation(
      this.app,
      options.commandId
    ).catch(() => null);
    const prompt = this._buildCommandInsertAIPrompt({
      commandId: options.commandId,
      path: editorWidget.context.path,
      suggestedSnippet: options.suggestedSnippet,
      appVariableName: options.appVariableName,
      commandArguments
    });

    await this._openOrRevealAIChat({ input: prompt });
  }

  /**
   * Whether the AI chat is available: jupyterlab-chat and the Jupyternaut persona.
   */
  private _isAIChatAvailable(): boolean {
    return (
      this.app.commands.hasCommand(JUPYTERLAB_CHAT_OPEN_WITH_MESSAGE_COMMAND) &&
      this.app.commands.hasCommand(JUPYTERNAUT_LITE_OPEN_SETTINGS_COMMAND)
    );
  }

  /**
   * Open the playground AI chat in the side panel, with an optional prompt.
   *
   * One chat is reused until the page reloads.
   */
  private async _openOrRevealAIChat(options?: {
    input?: string;
  }): Promise<void> {
    if (!this._isAIChatAvailable()) {
      throw new AIChatError('install-unavailable', AI_CHAT_INSTALL_HINT);
    }
    if (!(await this._hasConfiguredAIProvider())) {
      throw new AIChatError('provider-setup-required', AI_PROVIDER_SETUP_HINT);
    }

    if (!this._aiChatPath) {
      this._aiChatPath = await this._createAIChatFile();
    }

    await this.app.commands.execute(JUPYTERLAB_CHAT_OPEN_WITH_MESSAGE_COMMAND, {
      name: this._aiChatPath,
      // An empty directory resolves `name` from the root of the contents.
      path: '',
      inSidePanel: true,
      input: options?.input ?? ''
    });
  }

  /**
   * Create the playground chat file; prompts sent while it is created wait for the same file.
   */
  private _createAIChatFile(): Promise<string> {
    if (!this._aiChatFilePromise) {
      this._aiChatFilePromise = this.app.commands
        .execute(JUPYTERLAB_CHAT_CREATE_COMMAND, { inSidePanel: true })
        .then(path => {
          if (typeof path !== 'string' || !path) {
            throw new Error('Could not create a chat file.');
          }
          return path;
        })
        .finally(() => {
          this._aiChatFilePromise = null;
        });
    }
    return this._aiChatFilePromise;
  }

  private async _openAIChatWithSetupFallback(options?: {
    input?: string;
  }): Promise<AIChatOpenStatus> {
    try {
      await this._openOrRevealAIChat(options);
      return 'opened';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const aiErrorCode = error instanceof AIChatError ? error.code : null;

      if (aiErrorCode === 'provider-setup-required') {
        Notification.warning(
          'No AI provider configured. Configure a provider in Jupyternaut Settings to continue.',
          {
            autoClose: false,
            actions: [
              {
                label: 'Configure Provider',
                displayType: 'accent',
                callback: () => {
                  void this._openAISettingsInMainArea().then(
                    didOpenSettings => {
                      if (!didOpenSettings) {
                        Notification.warning(
                          'Could not open Jupyternaut Settings. Open Jupyternaut Settings from the Settings menu to continue.',
                          {
                            autoClose: 5000
                          }
                        );
                      }
                    }
                  );
                }
              }
            ]
          }
        );
        return 'provider-setup-required';
      }

      if (aiErrorCode === 'install-unavailable') {
        Notification.warning(AI_CHAT_INSTALL_HINT, {
          autoClose: 4500
        });
        return 'install-unavailable';
      }

      Notification.warning(`Could not open AI chat: ${message}`, {
        autoClose: 5000
      });
      return 'failed';
    }
  }

  private async _openAISettingsInMainArea(): Promise<boolean> {
    if (!this.app.commands.hasCommand(JUPYTERNAUT_LITE_OPEN_SETTINGS_COMMAND)) {
      return false;
    }
    try {
      await this.app.commands.execute(JUPYTERNAUT_LITE_OPEN_SETTINGS_COMMAND);
      return true;
    } catch {
      return false;
    }
  }

  private async _loadJupyternautSettings(): Promise<ISettingRegistry.ISettings | null> {
    if (this._jupyternautSettings) {
      return this._jupyternautSettings;
    }
    if (this._jupyternautSettingsLoadPromise) {
      return this._jupyternautSettingsLoadPromise;
    }

    this._jupyternautSettingsLoadPromise = this.settingRegistry
      .load(JUPYTERNAUT_LITE_SETTINGS_PLUGIN_ID)
      .then(settings => {
        this._jupyternautSettings = settings;
        settings.changed.connect(() => {
          void this._updateAskAILogEntryActionRegistration();
        });
        return settings;
      })
      .catch(() => null)
      .finally(() => {
        this._jupyternautSettingsLoadPromise = null;
      });

    return this._jupyternautSettingsLoadPromise;
  }

  private async _hasConfiguredAIProvider(): Promise<boolean> {
    const aiSettings = await this._loadJupyternautSettings();
    if (!aiSettings) {
      return false;
    }

    const providersValue = aiSettings.get('providers').composite;
    if (!Array.isArray(providersValue) || providersValue.length === 0) {
      return false;
    }

    const defaultProviderValue = aiSettings.get('defaultProvider').composite;
    if (typeof defaultProviderValue !== 'string') {
      return false;
    }
    const defaultProviderId = defaultProviderValue.trim();
    if (!defaultProviderId) {
      return false;
    }

    return providersValue.some(rawProvider => {
      if (
        !rawProvider ||
        typeof rawProvider !== 'object' ||
        Array.isArray(rawProvider)
      ) {
        return false;
      }

      const provider = rawProvider as Record<string, unknown>;
      if (
        typeof provider.id !== 'string' ||
        typeof provider.provider !== 'string' ||
        typeof provider.model !== 'string'
      ) {
        return false;
      }

      return (
        provider.id.trim() === defaultProviderId &&
        provider.provider.trim().length > 0 &&
        provider.model.trim().length > 0
      );
    });
  }

  private async _updateAskAILogEntryActionRegistration(): Promise<void> {
    const registrationEpoch = ++this._askAILogEntryActionRegistrationEpoch;
    this._askAILogEntryActionDisposable?.dispose();
    this._askAILogEntryActionDisposable = null;

    if (!this._isAIChatAvailable()) {
      return;
    }
    if (!(await this._hasConfiguredAIProvider())) {
      return;
    }
    try {
      const disposable = await this._registerAskAILogEntryAction();
      if (registrationEpoch !== this._askAILogEntryActionRegistrationEpoch) {
        disposable?.dispose();
        return;
      }
      this._askAILogEntryActionDisposable = disposable;
    } catch (error) {
      console.warn(
        'Failed to update js-logs Ask AI action registration.',
        error
      );
    }
  }

  private async _registerAskAILogEntryAction(): Promise<{
    dispose: () => void;
  } | null> {
    const actionRegistry = await this.app.resolveOptionalService(
      ILogEntryActionRegistry
    );
    if (!actionRegistry) {
      return null;
    }

    try {
      return actionRegistry.register({
        id: ASK_AI_LOG_ENTRY_ACTION_ID,
        label: 'Ask AI',
        caption: 'Open AI chat and include this log entry for debugging',
        isVisible: message => {
          if (message.level !== 'error' && message.level !== 'critical') {
            return false;
          }
          return this._extractTextFromLogEntryMessage(message).length > 0;
        },
        execute: message => {
          void this._openAIChatForLogEntry(message);
        }
      });
    } catch (error) {
      console.warn('Failed to register js-logs Ask AI action.', error);
      return null;
    }
  }

  private async _openAIChatForLogEntry(
    message: ILogEntryActionMessage
  ): Promise<void> {
    try {
      const prompt = this._buildLogEntryAIPrompt(message);
      if (!prompt) {
        return;
      }
      await this._openOrRevealAIChat({ input: prompt });
    } catch (error) {
      const aiErrorCode = error instanceof AIChatError ? error.code : null;
      if (
        aiErrorCode === 'provider-setup-required' ||
        aiErrorCode === 'install-unavailable'
      ) {
        await this._openAIChatWithSetupFallback();
        return;
      }

      const details = error instanceof Error ? error.message : String(error);
      Notification.warning(
        `Could not prepare AI chat from log entry: ${details}`,
        {
          autoClose: 5000
        }
      );
    }
  }

  private _buildLogEntryAIPrompt(message: ILogEntryActionMessage): string {
    const rawText = this._extractTextFromLogEntryMessage(message);
    if (!rawText) {
      return '';
    }
    if (rawText.length > LOG_ENTRY_PROMPT_MAX_OUTPUT_LENGTH) {
      return `${rawText.slice(0, LOG_ENTRY_PROMPT_MAX_OUTPUT_LENGTH)}\n...`;
    }
    return rawText;
  }

  private _extractTextFromLogEntryMessage(
    message: ILogEntryActionMessage
  ): string {
    const rawData = message.output['data'];
    if (
      typeof rawData !== 'object' ||
      rawData === null ||
      Array.isArray(rawData)
    ) {
      return '';
    }

    const text = (rawData as Record<string, unknown>)['text/plain'];
    if (typeof text === 'string') {
      return text.trim();
    }
    if (Array.isArray(text) && text.every(item => typeof item === 'string')) {
      return text.join('').trim();
    }
    return '';
  }

  /**
   * Starter prompt for a new plugin file, ready to send as is.
   *
   * A non-empty prompt also makes jupyterlab-chat focus the chat input.
   */
  private _buildNewPluginAIPrompt(path: string): string {
    const normalizedPath = ContentUtils.normalizeContentsPath(path);
    return `Help me build a JupyterLab plugin in ${normalizedPath}. First, ask me what the plugin should do.`;
  }

  private _buildCommandInsertAIPrompt(options: {
    commandId: string;
    path: string;
    suggestedSnippet: string;
    appVariableName: string | null;
    commandArguments: ICommandArgumentDocumentation | null;
  }): string {
    const normalizedPath = ContentUtils.normalizeContentsPath(options.path);
    const appContextInstruction = options.appVariableName
      ? `Use the activate() app variable: ${options.appVariableName}.`
      : 'If app is missing, add JupyterFrontEnd import and declare activate(app: JupyterFrontEnd, ...).';
    const commandArgumentsInstruction =
      this._buildCommandArgumentsPromptSection(options.commandArguments);
    return [
      'Insert this command execution in the best location in this file.',
      'Keep exactly one final execute() call for this command.',
      'Use the currently open editor content as the source of truth.',
      appContextInstruction,
      commandArgumentsInstruction,
      `Command ID: ${options.commandId}`,
      `Suggested command call: ${options.suggestedSnippet}`,
      `File: ${normalizedPath || '(unsaved)'}`
    ]
      .filter(Boolean)
      .join('\n');
  }

  private _buildCommandArgumentsPromptSection(
    commandArguments: ICommandArgumentDocumentation | null
  ): string {
    if (!commandArguments) {
      return '';
    }

    const sections: string[] = [];
    if (commandArguments.usage) {
      sections.push(`Usage:\n${commandArguments.usage}`);
    }
    if (commandArguments.args) {
      sections.push(
        `Arguments Schema: ${JSON.stringify(commandArguments.args)}`
      );
    }
    if (sections.length === 0) {
      return '';
    }

    return `Command Arguments:\n${sections.join('\n\n')}`;
  }

  private _commandExecutionSnippet(
    commandId: string,
    appVariableName: string
  ): string {
    const escapedCommandId = commandId
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'");
    return `${appVariableName}.commands.execute('${escapedCommandId}');`;
  }

  private _getEditableEditor(): {
    editorWidget: IDocumentWidget<FileEditor>;
    sourceModel: NonNullable<FileEditor['model']>;
  } | null {
    const editorWidget = this.editorTracker.currentWidget;
    if (!editorWidget || editorWidget !== this.app.shell.currentWidget) {
      return null;
    }

    const sourceModel = editorWidget.content.model;
    if (!sourceModel || !sourceModel.sharedModel) {
      return null;
    }

    return {
      editorWidget,
      sourceModel
    };
  }

  private _hasEditableEditor(): boolean {
    return this._getEditableEditor() !== null;
  }

  private async _requireEditableEditor(noEditorMessage: string): Promise<{
    editorWidget: IDocumentWidget<FileEditor>;
    sourceModel: NonNullable<FileEditor['model']>;
  } | null> {
    const activeEditor = this._getEditableEditor();
    if (activeEditor) {
      return activeEditor;
    }

    if (!this.editorTracker.currentWidget) {
      await showDialog({
        title: 'No active editor',
        body: noEditorMessage,
        buttons: [Dialog.okButton()]
      });
      return null;
    }

    await showDialog({
      title: 'No editable content',
      body: 'The active tab does not expose editable source text.',
      buttons: [Dialog.okButton()]
    });
    return null;
  }

  /**
   * Set up a collapsed bottom bar that appears when console logs arrive.
   * Shows an unread count with color-coded severity. Clicking the bar
   * opens the full js-logs panel and resets the badge.
   */
  private _setupLogsBadge(): void {
    const { commands } = this.app;
    const JS_LOGS_OPEN = 'js-logs:open';
    const MAX_BUFFER = 1000;

    let unreadCount = 0;
    let hasError = false;
    let hasWarning = false;
    let replaying = false;
    const logBuffer: Array<{
      method: (...a: any[]) => void;
      args: any[];
    }> = [];

    // Create badge bar as a compact floating chip.
    const badgeBar = document.createElement('div');
    badgeBar.id = 'jp-plugin-playground-log-badge';
    badgeBar.className = 'jp-PluginPlayground-logBadgeBar';
    badgeBar.style.display = 'none';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'jp-PluginPlayground-logBadgeBar-label';

    const closeBtn = document.createElement('span');
    closeBtn.className = 'jp-PluginPlayground-logBadgeBar-close';
    closeBtn.textContent = '\u00d7';
    closeBtn.title = 'Dismiss';

    badgeBar.appendChild(labelSpan);
    badgeBar.appendChild(closeBtn);

    const resetBadge = (): void => {
      unreadCount = 0;
      hasError = false;
      hasWarning = false;
      logBuffer.length = 0;
      updateBadge();
    };

    const getTrackedLogPanel = () => {
      if (!this.logConsoleTracker) {
        return null;
      }
      const currentWidget = this.logConsoleTracker.currentWidget;
      if (currentWidget && !currentWidget.isDisposed) {
        return currentWidget;
      }

      let firstTrackedWidget: typeof currentWidget = null;
      this.logConsoleTracker.forEach(widget => {
        if (!firstTrackedWidget && !widget.isDisposed) {
          firstTrackedWidget = widget;
        }
      });
      return firstTrackedWidget;
    };

    // Check if the js-logs panel is currently open and visible.
    const isPanelVisible = (): boolean => {
      if (!commands.hasCommand(JS_LOGS_OPEN)) {
        return false;
      }
      const trackedPanel = getTrackedLogPanel();
      return !!(
        trackedPanel &&
        trackedPanel.isAttached &&
        trackedPanel.isVisible
      );
    };

    // Focus the existing log console panel instead of toggling it closed.
    const focusLogPanel = (): void => {
      const trackedPanel = getTrackedLogPanel();
      if (trackedPanel) {
        this.app.shell.activateById(trackedPanel.id);
        return;
      }
      void commands.execute(JS_LOGS_OPEN);
    };

    const updateBadge = (): void => {
      if (unreadCount === 0) {
        badgeBar.style.display = 'none';
        return;
      }
      badgeBar.style.display = '';
      labelSpan.textContent = `JS Logs (${unreadCount})`;
      badgeBar.classList.toggle(
        'jp-PluginPlayground-logBadgeBar-error',
        hasError
      );
      badgeBar.classList.toggle(
        'jp-PluginPlayground-logBadgeBar-warning',
        !hasError && hasWarning
      );
    };

    // Click label → open or focus logs panel, replay buffer, clear badge.
    labelSpan.addEventListener('click', () => {
      if (!commands.hasCommand(JS_LOGS_OPEN)) {
        resetBadge();
        return;
      }
      const panelExists = getTrackedLogPanel() !== null;
      if (panelExists) {
        // Panel already open.
        focusLogPanel();
        resetBadge();
      } else {
        // Panel doesn't exist.
        commands.execute(JS_LOGS_OPEN);
        const entries = logBuffer.slice();
        resetBadge();
        setTimeout(() => {
          replaying = true;
          for (const entry of entries) {
            entry.method.apply(console, entry.args);
          }
          replaying = false;
        }, 200);
      }
    });

    // Click × → just dismiss without opening.
    closeBtn.addEventListener('click', e => {
      e.stopPropagation();
      resetBadge();
    });

    document.body.appendChild(badgeBar);

    const onLog = (
      level: 'error' | 'warning' | 'info',
      method: (...a: any[]) => void,
      args: any[]
    ): void => {
      if (replaying || isPanelVisible()) {
        return;
      }
      unreadCount++;
      if (level === 'error') {
        hasError = true;
      } else if (level === 'warning') {
        hasWarning = true;
      }
      if (logBuffer.length < MAX_BUFFER) {
        logBuffer.push({ method, args: [...args] });
      }
      updateBadge();
    };

    // Track logs only when they come from this JupyterLab origin.
    const isRelevantSource = (source?: string): boolean => {
      if (!source || source.startsWith('webpack://')) {
        return true;
      }
      try {
        const parsed = new URL(source, window.location.href);
        if (parsed.origin !== window.location.origin) {
          return false;
        }
        return true;
      } catch {
        return true;
      }
    };

    // Intercepts — count, buffer, then forward to the previous handler.
    const wrap = (
      method: (...args: any[]) => void,
      level: 'error' | 'warning' | 'info'
    ): ((...args: any[]) => void) => {
      return (...args: any[]): void => {
        const isIgnoredMessage = args.some(
          arg =>
            typeof arg === 'string' &&
            (arg.includes('Observed element mutated') ||
              arg.includes("don't worry, about SyntaxError") ||
              arg.includes('/lite/api/all.json'))
        );
        if (isIgnoredMessage) {
          method.apply(console, args);
          return;
        }

        const stackSources = new Error().stack
          ?.split('\n')
          .slice(2)
          .join('\n')
          .match(/(?:https?:\/\/|blob:|webpack:\/\/)[^\s)]+/g);
        if (!stackSources || stackSources.every(isRelevantSource)) {
          onLog(level, method, args);
        }
        method.apply(console, args);
      };
    };

    window.console.debug = wrap(console.debug, 'info');
    window.console.log = wrap(console.log, 'info');
    window.console.info = wrap(console.info, 'info');
    window.console.warn = wrap(console.warn, 'warning');
    window.console.error = wrap(console.error, 'error');

    window.onerror = ((): (typeof window)['onerror'] => {
      const prev = window.onerror;
      return (msg, url, line, col, error): boolean => {
        if (!replaying && isRelevantSource(url ?? undefined)) {
          unreadCount++;
          hasError = true;
          if (logBuffer.length < MAX_BUFFER) {
            logBuffer.push({
              method: console.error,
              args: [`${url}:${line}:${col} ${msg}\n${error}`]
            });
          }
          updateBadge();
        }
        if (prev) {
          return prev(msg, url, line, col, error) as boolean;
        }
        return false;
      };
    })();
  }

  private readonly _fallbackExampleDescription =
    'No description provided by this example.';
  private readonly _inFlightLoads = new Map<
    string,
    Promise<IPluginLoadResult>
  >();
  private readonly _exportToolbar = new ExportToolbarController();
  private readonly _shareViaLinkController: ShareViaLinkController;
  private readonly _loadOnSaveByFile = new Set<string>();
  private readonly _loadOnSaveToggleRefreshers = new Set<() => void>();
  private _sharedFileCueWidgetId: string | null = null;
  private _dismissSharedFileCue: (() => void) | null = null;
  private readonly _layoutHideFromInitialUrl: ILayoutHideSelection;
  private readonly _tokenMap = new Map<string, Token<string>>();
  private readonly _tokenDescriptionMap = new Map<string, string>();
  private readonly _documentationWidgets = new Map<
    string,
    MainAreaWidget<IFrame>
  >();
  private readonly _pluginLocalStylePaths = new Map<string, Set<string>>();
  private readonly _loadedPluginRecords = new Map<
    string,
    LoadedPluginsSidebar.ILoadedPluginRecord
  >();
  private readonly _profile: ProfileManager;
  private _profileNotice: { id: string; message: string } | null = null;
  private readonly _dynamicSettingPlugins = new Map<
    string,
    ISettingRegistry.ISchema
  >();
  private _aiChatPath: string | null = null;
  private _aiChatFilePromise: Promise<string> | null = null;
  private _jupyternautSettings: ISettingRegistry.ISettings | null = null;
  private _jupyternautSettingsLoadPromise: Promise<ISettingRegistry.ISettings | null> | null =
    null;
  private _askAILogEntryActionRegistrationEpoch = 0;
  private _askAILogEntryActionDisposable: { dispose: () => void } | null = null;
  private _commandInsertMode: CommandInsertMode = DEFAULT_COMMAND_INSERT_MODE;
  private _playgroundSidebar: SidePanel | null = null;
  private _tokenSidebar: TokenSidebar | null = null;
  private _loadedPluginsSidebar: LoadedPluginsSidebar | null = null;
  private _documentationWidgetId = 0;
}

/**
 * Initialization data for the @jupyterlab/plugin-playground extension.
 */
const mainPlugin: JupyterFrontEndPlugin<IPluginPlayground> = {
  id: '@jupyterlab/plugin-playground:plugin',
  description:
    'Provide a playground for developing and testing JupyterLab plugins.',
  autoStart: true,
  provides: IPluginPlayground,
  requires: [
    ISettingRegistry,
    ICommandPalette,
    IEditorTracker,
    IToolbarWidgetRegistry
  ],
  optional: [
    ICompletionProviderManager,
    IFileBrowserFactory,
    ILauncher,
    IDocumentManager,
    ILogConsoleTracker,
    IInfo
  ],
  activate: (
    app: JupyterFrontEnd,
    settingRegistry: ISettingRegistry,
    commandPalette: ICommandPalette,
    editorTracker: IEditorTracker,
    toolbarWidgetRegistry: IToolbarWidgetRegistry,
    completionManager: ICompletionProviderManager | null,
    fileBrowserFactory: IFileBrowserFactory | null,
    launcher: ILauncher | null,
    documentManager: IDocumentManager | null,
    logConsoleTracker: ILogConsoleTracker | null,
    info: IInfo | null
  ): IPluginPlayground => {
    if (completionManager) {
      completionManager.registerProvider(new CommandCompletionProvider(app));
    }

    let playground: PluginPlayground | null = null;

    // In order to accommodate loading ipywidgets and other AMD modules, we
    // load RequireJS before loading any custom extensions.
    const requirejsLoader = new RequireJSLoader();

    const playgroundReady = Promise.all([
      settingRegistry.load(mainPlugin.id),
      requirejsLoader.load()
    ]).then(([settings, requirejs]) => {
      playground = new PluginPlayground(
        app,
        settingRegistry,
        commandPalette,
        editorTracker,
        fileBrowserFactory,
        launcher,
        documentManager,
        settings,
        requirejs,
        toolbarWidgetRegistry,
        logConsoleTracker,
        info
      );
      return playground;
    });
    void playgroundReady.catch(error => {
      console.error('Plugin Playground initialization failed.', error);
    });

    const api: IPluginPlayground = {
      registerKnownModule: async (known: IKnownModule) => {
        if (playground) {
          await playground.registerKnownModule(known);
          return;
        }
        registerKnownModule(known);
      },
      shareViaLink: async (path?: string) => {
        if (!playground) {
          try {
            await playgroundReady;
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            throw new Error(
              `Plugin Playground failed to initialize. ${message}`
            );
          }
        }
        if (!playground) {
          throw new Error('Plugin Playground is not ready yet. Try again.');
        }
        return (await app.commands.execute(
          CommandIDs.shareViaLink,
          path ? { path } : {}
        )) as IPluginShareResult;
      }
    };

    // We could convert to `async` and use `await` but we don't, because a failure
    // would freeze JupyterLab on splash screen; this way if it fails to load,
    // only the plugin is affected, not the entire application.

    return api;
  }
};

const notebookTreePlugin: JupyterFrontEndPlugin<void> = {
  id: '@jupyterlab/plugin-playground:notebook-tree',
  description: 'Adds a Plugin Playground entry to Notebook tree New dropdown.',
  autoStart: true,
  optional: [IToolbarWidgetRegistry, IMainMenu],
  activate: (
    app: JupyterFrontEnd,
    toolbarWidgetRegistry: IToolbarWidgetRegistry | null,
    mainMenu: IMainMenu | null
  ): void => {
    if (
      !app.hasPlugin(NOTEBOOK_SHELL_PLUGIN_ID) &&
      !app.hasPlugin(NOTEBOOK_TREE_WIDGET_PLUGIN_ID)
    ) {
      return;
    }

    if (!app.commands.hasCommand(CommandIDs.createNewFileFromNotebookTree)) {
      app.commands.addCommand(CommandIDs.createNewFileFromNotebookTree, {
        label: 'Start from File',
        caption:
          'Create a new TypeScript plugin file and open the playground sidebar',
        describedBy: { args: CREATE_PLUGIN_FROM_NOTEBOOK_TREE_ARGS_SCHEMA },
        icon: tokenSidebarIcon,
        execute: async args => {
          const rawCwdArg = typeof args.cwd === 'string' ? args.cwd.trim() : '';
          const normalizedCwdArg =
            ContentUtils.normalizeContentsPath(rawCwdArg);
          const model = await app.serviceManager.contents.newUntitled({
            ...(normalizedCwdArg ? { path: normalizedCwdArg } : {}),
            type: 'file',
            ext: 'ts'
          });
          const openPath = model.path;

          await app.serviceManager.contents.save(openPath, {
            type: 'file',
            format: 'text',
            content: PLUGIN_TEMPLATE
          });

          if (typeof window !== 'undefined') {
            window.sessionStorage.setItem(NOTEBOOK_TREE_OPEN_SIDEBAR_KEY, '1');
          }
          await app.commands.execute('docmanager:open', {
            path: openPath
          });
          return openPath;
        }
      });
    }

    if (
      !app.commands.hasCommand(CommandIDs.createNewFileWithAIFromNotebookTree)
    ) {
      app.commands.addCommand(CommandIDs.createNewFileWithAIFromNotebookTree, {
        label: 'Build with AI',
        caption:
          'Create a new TypeScript plugin file and open AI chat setup for guided building',
        describedBy: { args: CREATE_PLUGIN_FROM_NOTEBOOK_TREE_ARGS_SCHEMA },
        icon: offlineBoltIcon,
        execute: async args => {
          if (typeof window !== 'undefined') {
            window.sessionStorage.setItem(NOTEBOOK_TREE_OPEN_AI_CHAT_KEY, '1');
          }
          return app.commands.execute(
            CommandIDs.createNewFileFromNotebookTree,
            args
          );
        }
      });
    }

    if (!app.commands.hasCommand(CommandIDs.takeTourFromNotebookTree)) {
      app.commands.addCommand(CommandIDs.takeTourFromNotebookTree, {
        label: 'Take the Tour',
        caption:
          'Open a first-time-friendly tour of Plugin Playground and AI setup',
        describedBy: { args: CREATE_PLUGIN_FROM_NOTEBOOK_TREE_ARGS_SCHEMA },
        icon: infoIcon,
        execute: async args => {
          const rawCwdArg = typeof args.cwd === 'string' ? args.cwd.trim() : '';
          const normalizedCwdArg =
            ContentUtils.normalizeContentsPath(rawCwdArg);
          return app.commands.execute(
            CommandIDs.takeTour,
            normalizedCwdArg ? { cwd: normalizedCwdArg } : {}
          );
        }
      });
    }

    if (mainMenu) {
      const hasStartFromFileEntry = mainMenu.fileMenu.newMenu.items.some(
        item =>
          item.type === 'command' &&
          item.command === CommandIDs.createNewFileFromNotebookTree
      );
      if (!hasStartFromFileEntry) {
        mainMenu.fileMenu.newMenu.addItem({
          command: CommandIDs.createNewFileFromNotebookTree
        });
      }
      const hasBuiltWithAIEntry = mainMenu.fileMenu.newMenu.items.some(
        item =>
          item.type === 'command' &&
          item.command === CommandIDs.createNewFileWithAIFromNotebookTree
      );
      if (!hasBuiltWithAIEntry) {
        mainMenu.fileMenu.newMenu.addItem({
          command: CommandIDs.createNewFileWithAIFromNotebookTree
        });
      }
      const hasTakeTourEntry = mainMenu.fileMenu.newMenu.items.some(
        item =>
          item.type === 'command' &&
          item.command === CommandIDs.takeTourFromNotebookTree
      );
      if (!hasTakeTourEntry) {
        mainMenu.fileMenu.newMenu.addItem({
          command: CommandIDs.takeTourFromNotebookTree
        });
      }
    }

    if (!toolbarWidgetRegistry) {
      return;
    }

    let baseNewDropdownFactory: ((browser: Widget) => Widget) | undefined;
    let isInstallingNewDropdownFactory = false;

    const wrappedNewDropdownFactory = (browser: Widget): Widget => {
      const widget: Widget = baseNewDropdownFactory
        ? baseNewDropdownFactory(browser)
        : new Widget();
      if (!(widget instanceof MenuBar) || widget.menus.length === 0) {
        return widget;
      }
      const newMenu = widget.menus[0];
      const hasStartFromFileEntry = newMenu.items.some(
        item =>
          item.type === 'command' &&
          item.command === CommandIDs.createNewFileFromNotebookTree
      );
      if (!hasStartFromFileEntry) {
        newMenu.addItem({
          command: CommandIDs.createNewFileFromNotebookTree
        });
      }
      const hasBuiltWithAIEntry = newMenu.items.some(
        item =>
          item.type === 'command' &&
          item.command === CommandIDs.createNewFileWithAIFromNotebookTree
      );
      if (!hasBuiltWithAIEntry) {
        newMenu.addItem({
          command: CommandIDs.createNewFileWithAIFromNotebookTree
        });
      }
      const hasTakeTourEntry = newMenu.items.some(
        item =>
          item.type === 'command' &&
          item.command === CommandIDs.takeTourFromNotebookTree
      );
      if (!hasTakeTourEntry) {
        newMenu.addItem({
          command: CommandIDs.takeTourFromNotebookTree
        });
      }
      return widget;
    };

    toolbarWidgetRegistry.factoryAdded.connect((_sender, toolbarItemName) => {
      if (
        toolbarItemName !== NOTEBOOK_NEW_DROPDOWN_TOOLBAR_ITEM ||
        isInstallingNewDropdownFactory
      ) {
        return;
      }
      isInstallingNewDropdownFactory = true;
      try {
        const previousFactory = toolbarWidgetRegistry.addFactory<Widget>(
          NOTEBOOK_FILE_BROWSER_FACTORY,
          NOTEBOOK_NEW_DROPDOWN_TOOLBAR_ITEM,
          wrappedNewDropdownFactory
        );
        if (previousFactory && previousFactory !== wrappedNewDropdownFactory) {
          baseNewDropdownFactory = previousFactory;
        }
      } finally {
        isInstallingNewDropdownFactory = false;
      }
    });

    isInstallingNewDropdownFactory = true;
    try {
      const previousFactory = toolbarWidgetRegistry.addFactory<Widget>(
        NOTEBOOK_FILE_BROWSER_FACTORY,
        NOTEBOOK_NEW_DROPDOWN_TOOLBAR_ITEM,
        wrappedNewDropdownFactory
      );
      if (previousFactory && previousFactory !== wrappedNewDropdownFactory) {
        baseNewDropdownFactory = previousFactory;
      }
    } finally {
      isInstallingNewDropdownFactory = false;
    }
  }
};

/**
 * Record a complete start where the main plugin cannot do it.
 *
 * The REPL application, for example, has no file editor, thus the main plugin
 * does not start there.
 */
const startPlugin: JupyterFrontEndPlugin<void> = {
  id: '@jupyterlab/plugin-playground:start',
  description:
    'Records that the application started, for the safe mode of the profile.',
  autoStart: true,
  activate: (app: JupyterFrontEnd): void => {
    void app.started.then(() => {
      if (!app.isPluginActivated(mainPlugin.id)) {
        markStartComplete(PageConfig.getOption('baseUrl'));
      }
    });
  }
};

const plugins: JupyterFrontEndPlugin<any>[] = [
  notebookTreePlugin,
  mainPlugin,
  startPlugin
];

export default plugins;
export type { IKnownModule };
