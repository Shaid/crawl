/**
 * What the interpreter asks of the machine around it. Every method corresponds to one routine of the original
 * outside the interpreter proper (OS, graphics or sound code), so a harness can log the same calls.
 */
export interface Host {
  /** draw the bitmap of the element at `elem`, clipped to the rectangle words at G.clip */
  blit(elem: number): void;
  /** clear the back buffer inside the rectangle at G.rect */
  clearRect(): void;
  /** present the rectangle at G.rect (one-buffer hosts can ignore it) */
  presentRect(): void;
  /** raw routine call with no return value the VM uses; `regs` are the values the original passes */
  call(name: string, ...regs: number[]): void;
  /** raw routine call returning a value */
  query(name: string, ...regs: number[]): number;
  /** file services for script loading: the unpacked content of a script file, or undefined */
  script(name: string): ScriptFile | undefined;
  /** plain data files of the game: returns a handle, negative when missing; `create` starts the file empty */
  fileOpen(name: string, create: boolean): number;
  fileRead(handle: number, length: number): Uint8Array;
  fileWrite(handle: number, data: Uint8Array): void;
  fileClose(handle: number): void;
  fileSeek(handle: number, offset: number): void;
}

/** A script file as the loader sees it after unpacking. */
export interface ScriptFile {
  /** header word 0 (0 = main script) */
  isMain: boolean;
  /** packer magic long as stored in the file */
  magic: number;
  /** the 16 bytes of memory sizes that only the main script has */
  spec?: Uint8Array;
  /** the unpacked script */
  data: Uint8Array;
}
