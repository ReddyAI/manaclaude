/** A sentence that is read piece by piece. */
export class Said {
  constructor(public text: string) {}
  /** Cuts the first match out of the text and hands it over. */
  take(pattern: RegExp): RegExpExecArray | null {
    return this.cut(pattern.exec(this.text));
  }
  cut(found: RegExpExecArray | null): RegExpExecArray | null {
    if (found)
      this.text = `${this.text.slice(0, found.index)} ${this.text.slice(found.index + found[0].length)}`;
    return found;
  }
}
