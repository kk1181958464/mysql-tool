import type * as Monaco from 'monaco-editor'

const DARK_THEME = 'kmysql-dark'
const LIGHT_THEME = 'kmysql-light'

export function defineMonacoThemes(monaco: typeof Monaco): void {
  monaco.editor.defineTheme(DARK_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'e4e4ec', fontStyle: 'bold' },
      { token: 'string', foreground: '86efac' },
      { token: 'number', foreground: 'fcd34d' },
      { token: 'comment', foreground: '5a5a66', fontStyle: 'italic' },
      { token: 'predefined', foreground: 'a1a1b0' },
      { token: 'operator', foreground: '9898a2' },
    ],
    colors: {
      'editor.background': '#121215',
      'editor.foreground': '#e4e4e8',
      'editor.lineHighlightBackground': '#19191e',
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#ffffff1f',
      'editor.inactiveSelectionBackground': '#ffffff12',
      'editorCursor.foreground': '#f4f4f6',
      'editorLineNumber.foreground': '#3e3e47',
      'editorLineNumber.activeForeground': '#9898a2',
      'editorWidget.background': '#1b1b20',
      'editorWidget.border': '#2a2a32',
      'editorSuggestWidget.background': '#1b1b20',
      'editorSuggestWidget.border': '#2a2a32',
      'editorSuggestWidget.selectedBackground': '#ffffff16',
      'editorSuggestWidget.highlightForeground': '#f4f4f6',
      'scrollbarSlider.background': '#ffffff1c',
      'scrollbarSlider.hoverBackground': '#ffffff30',
    },
  })

  monaco.editor.defineTheme(LIGHT_THEME, {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: '141417', fontStyle: 'bold' },
      { token: 'string', foreground: '15803d' },
      { token: 'number', foreground: 'b45309' },
      { token: 'comment', foreground: '9e9ea9', fontStyle: 'italic' },
      { token: 'predefined', foreground: '52525b' },
      { token: 'operator', foreground: '63636e' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#18181b',
      'editor.lineHighlightBackground': '#f6f6f8',
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#14141718',
      'editor.inactiveSelectionBackground': '#1414170d',
      'editorCursor.foreground': '#141417',
      'editorLineNumber.foreground': '#c6c6cf',
      'editorLineNumber.activeForeground': '#63636e',
      'editorWidget.background': '#ffffff',
      'editorWidget.border': '#e4e4e7',
      'editorSuggestWidget.background': '#ffffff',
      'editorSuggestWidget.border': '#e4e4e7',
      'editorSuggestWidget.selectedBackground': '#1414170f',
      'editorSuggestWidget.highlightForeground': '#141417',
      'scrollbarSlider.background': '#1414171c',
      'scrollbarSlider.hoverBackground': '#14141733',
    },
  })
}

export function getMonacoTheme(theme: 'light' | 'dark'): string {
  return theme === 'dark' ? DARK_THEME : LIGHT_THEME
}
