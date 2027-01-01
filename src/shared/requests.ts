// The functions of AnvilApi that the app process answers.
export const requestNames = [
  'getState', 'createWorkspace', 'renameWorkspace', 'setWorkspaceColor', 'moveWorkspace',
  'closeWorkspace', 'createSession', 'renameSession', 'showSession', 'closeSession',
  'answerCloseQuestion', 'listFolder', 'selectFolder', 'setOptions', 'setDefaults', 'setTheme', 'setSound',
  'updateUsage', 'loadItems', 'findFile', 'readFile', 'complete', 'addPicture', 'send',
  'askSideQuestion', 'answer', 'answerQuestions', 'answerQuestion', 'stop', 'removeNotice'
] as const

type Answer<T> = T extends (...args: infer Args) => Promise<infer Reply>
  ? (...args: Args) => Reply | Promise<Reply>
  : never

export type Requests = { [Name in (typeof requestNames)[number]]: Answer<AnvilApi[Name]> }
