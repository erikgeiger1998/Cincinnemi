# Cincinnemi app

The app for iPhone, iPad, Android phones and tablets, and Google TV.

Building and installing it is described in the [main README](../../README.md#apps).

| Folder | Contents |
| --- | --- |
| `lib/` | The app. `screens/` has one file per screen; `theme.dart`, `icons.dart` and `ui.dart` hold the design |
| `test/` | Tests that run without a device |
| `integration_test/` | A walk through the whole app against a running server |
| `assets/fonts/` | Big Shoulders Display and Figtree, both under the SIL Open Font License |

The walk-through needs a server with a test account and a film with "Colour" in its name:

```bash
flutter test integration_test -d <device> --dart-define=SERVER=<address> --dart-define=USER=<name> --dart-define=PASSWORD=<password>
```
