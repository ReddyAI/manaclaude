import app from '../../../app.json';

describe('the copy of the data on the phone', () => {
  it("isn't copied to the Google account by Android: everything is on the backend", () => {
    expect(app.expo.android.allowBackup).toBe(false);
  });
});
