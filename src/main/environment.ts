import { app } from 'electron'
import { userInfo } from 'node:os'
import { homeDir } from './folders'
import { readTerminal } from './terminal'

export const dataFolder = app.getPath('userData')

// An app from Finder does not get the environment of the terminal. In development it does.
export const terminal = app.isPackaged
  ? app.whenReady().then(() =>
      readTerminal({
        shell: userInfo().shell!,
        home: homeDir(),
        locale: app.getSystemLocale(),
        env: process.env
      })
    )
  : undefined
