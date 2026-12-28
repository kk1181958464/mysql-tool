import type * as Monaco from 'monaco-editor'

const DARK_THEME = 'kmysql-dark'
const LIGHT_THEME = 'kmysql-light'

export function defineMonacoThemes(monaco: typeof Monaco): void {
  monaco.editor.defineTheme(DARK_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: '5eb0ff', fontStyle: 'bold' },
      { token: 'string', foreground: '30d158' },
      { token: 'number', foreground: '64d2ff' },
      { token: 'comment', foreground: '6e6e77', fontStyle: 'italic' },
      { token: 'predefined', foreground: 'bf5af2' },
      { token: 'operator', foreground: '98989f' },
    ],
    colors: {
      'editor.background': '#141416',
      'editor.foreground': '#f5f5f7',
      'editor.lineHighlightBackground': '#0a84ff18',
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#0a84ff33',
      'editor.inactiveSelectionBackground': '#0a84ff1a',
      'editorCursor.foreground': '#0a84ff',
      'editorLineNumber.foreground': '#52525b',
      'editorLineNumber.activeForeground': '#a1a1aa',
      'editorWidget.background': '#242428',
      'editorWidget.border': '#38383d',
      'editorSuggestWidget.background': '#242428',
      'editorSuggestWidget.border': '#38383d',
      'editorSuggestWidget.selectedBackground': '#0a84ff2a',
      'editorSuggestWidget.highlightForeground': '#5eb0ff',
      'scrollbarSlider.background': '#ffffff1c',
      'scrollbarSlider.hoverBackground': '#ffffff33',
    },
  })

  monaco.editor.defineTheme(LIGHT_THEME, {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: '0066dc', fontStyle: 'bold' },
      { token: 'string', foreground: '0b874b' },
      { token: 'number', foreground: '0d8a55' },
      { token: 'comment', foreground: '9ca3af', fontStyle: 'italic' },
      { token: 'predefined', foreground: '5856d6' },
      { token: 'operator', foreground: '636366' },
    ],
    colors: {
      'editor.background': '#f5f6fa',
      'editor.foreground': '#1c1c1e',
      'editor.lineHighlightBackground': '#007aff12',
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#007aff24',
      'editor.inactiveSelectionBackground': '#007aff12',
      'editorCursor.foreground': '#007aff',
      'editorLineNumber.foreground': '#b5b8c2',
      'editorLineNumber.activeForeground': '#636366',
      'editorWidget.background': '#ffffff',
      'editorWidget.border': '#e5e5ea',
      'editorSuggestWidget.background': '#ffffff',
      'editorSuggestWidget.border': '#e5e5ea',
      'editorSuggestWidget.selectedBackground': '#007aff16',
      'editorSuggestWidget.highlightForeground': '#007aff',
      'scrollbarSlider.background': '#1c1c1e1a',
      'scrollbarSlider.hoverBackground': '#1c1c1e33',
    },
  })
}

export function getMonacoTheme(theme: 'light' | 'dark'): string {
  return theme === 'dark' ? DARK_THEME : LIGHT_THEME
}
