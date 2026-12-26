# BRAT Guide for Plugin Developers

This guide explains how to set up your Obsidian plugin for beta testing with BRAT.

>[!WARNING]
>Please note: these notes only apply to plugins. Themes follow a different process.

## How Obsidian loads plugins

The following is a brief explanation of how the plugin works.

Obsidian looks at a plugin repository for a `manifest.json` file in the repository's root folder. The `manifest.json` file contains a version number for the plugin. Obsidian uses that version number to look for a "release" in that GitHub repository with the same version number. Once a matching release is found based on that version number, the `main.js`, `manifest.json`, and `styles.css` are downloaded by Obsidian and installed into your vault.

BRAT uses a slightly different approach for "Beta" versions of your plugin, but uses the same process to *install* your plugin.  

## How to prepare your plugin for BRAT

If you want to test pre-release versions of your plugin:

1. Create a GitHub release with a [semantic version number](https://semver.org/#semantic-versioning-specification-semver)

2. Optionally mark it as a pre-release

3. Include the `manifest.json`, `main.js`, and, if needed, `styles.css`, in the release assets

This gives you effectively the same "live" and "beta" channels, but managed entirely through GitHub's release system.

>[!IMPORTANT]
> Don't commit `manifest.json` to your default branch yet. Obsidian will pick up an update once the `manifest.json` in the default branch of your repository itself changes.
>
>If you publish a version for beta tests, you should not commit the change of the version number in `manifest.json` to your default branch yet.

## GitHub Releases and manifest.json

Since v1.1.0, BRAT primarily works with GitHub releases. When installing or updating a plugin, BRAT will:

1. For a specific version (frozen): Download that exact release version, regardless of whether it's marked as a pre-release

2. For latest version: Download the latest available release or pre-release, prioritizing by semantic version number of the release

The `manifest.json` is fetched directly from the release assets, making BRAT independent of the version numbering in the repository root.

## Release Tag and Name, and Manifest Version Handling

When BRAT installs or updates a plugin, it validates both the release tag version and the version in the `manifest.json` asset.

If there is a mismatch between the release tag version and name (e.g., `1.0.1-beta.0`) and the version in the released `manifest.json` asset (e.g. `1.0.0`), BRAT will:

- Use the release tag version as the source of truth
- Override the version in the `manifest.json` to match the release tag
- Display a notification about the mismatch

>[!IMPORTANT]
>Obsidian itself requires that release tag, release name, and the version stored in the released `manifest.json` [are the same](https://docs.obsidian.md/Plugins/Releasing/Release+your+plugin+with+GitHub+Actions). This applies to beta plugins tested with BRAT too. It is best you always ensure the version in your released `manifest.json` file matches your release tag version and release name. For example:
>
>- Release tag: `1.0.1-beta.0`
>- Release name: `1.0.1-beta.0`
>- Version in released `manifest.json`: `1.0.1-beta.0`
>
>BRAT is a bit opinionated with respect to semantic versions but will attempt to normalize non-standard version strings using the [`semver`](https://github.com/npm/node-semver?tab=readme-ov-file#coercion) library for comparison operations.

## Legacy: older BRAT installs and manifest-beta.json

Before v1.1.0, BRAT used an additional `manifest-beta.json` file in the repository root to override the version number in `manifest.json`. From version v1.1.0 on, BRAT will simply ignore a `manifest-beta.json` in your repository root.

As a developer, you might want to keep this file some time for backwards compatibility for users which still have older versions of BRAT installed. Alternatively, you might want to indicate to your users that your plugin  must be used with BRAT >= v1.1.0.

BRAT itself is backwards compatible with older Obsidian versions back to Obsidian v1.7.2.

## How BRAT works

BRAT examines your repository's GitHub releases. For installation and updates, it will:

1. Fetch the list of available releases

2. Select the appropriate release (specific version for frozen installs, latest by semver otherwise) based on the release tag

3. Download the `manifest.json`, `main.js`, and `styles.css` directly from the release assets

This approach makes BRAT more robust as it uses GitHub releases as the source of truth.

>[!IMPORTANT]
>Obsidian does not support the full `semver` spec. If you use `-preview` and other branches to build beta versions of your plugin, Obsidian will not pick up the final release automatically, unless the version number is bumped at least a minor release number higher than the beta version. In these cases, it is best to use BRAT to upgrade from to the latest release.
>
>If your users have installed a pre-release like `1.0.1-preview.1`, Obsidian will not pick up `1.0.1` once it's released, and they would have to update manually via BRAT.
>
>However, once `1.0.2` or higher is released, Obsidian's update mechanism will kick-in again, offering to upgrade the respective (pre-)release.
>
>The following table illustrates the results of a Semver compliant comparison from lowest to highest version and indicates which versions will and will not be picked up by Obsidian's update mechanism.
>
>| Semantic Versions | | |
>|---------|---|----------|
>| `1.0.0` | 1 | |
>| `1.0.1-alpha.25` | 2 | |
>| `1.0.1-beta.5`| 3 | |
>| *`1.0.1-preview.1`* | 4  | *Installed by user with BRAT* |
>| `1.0.1` | 5 | Not picked up by Obsidian's update mechanism |
>| **`1.0.2`** | 6 | **Picked up by Obsidian's update mechanism** |

## GitHub API Rate Limits

If you are a plugin developer yourself and/or do a lot of installing and reinstalling of plugins via BRAT, you might hit [GitHub API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#primary-rate-limit-for-unauthenticated-users) (60 request per hour for anonymous requests). You avoid this by adding a personal access token (PAT) to BRAT:

1. Create a [classical Token with the `public_repo` scope](https://github.com/settings/tokens/new?scopes=public_repo)
1. Add the created token on BRAT's **main settings** page

This increases the limit to 5000 requests per hour.

## Access to Private Repositories

If you want to provide read-only access to a private repository (e.g. for private beta tests) you must create a dedicated [PAT](https://github.com/settings/personal-access-tokens) for that repository. [Create a New fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) for the repository in question by selecting it under "Only selected repositories" for "Repository access" and grant "Read-only access" for the "Contents" repository permissions:

![image](https://github.com/user-attachments/assets/da16fb77-623e-4ee2-abf3-0b63ea216e89)

![image](https://github.com/user-attachments/assets/d2898fd5-17d8-49a9-be46-710382319d89)

## Managing beta plugin and theme lists in settings

The BRAT settings page includes lists for tracked beta plugins, themes and CSS snippets.

### Beta plugin list

Use this list to manage repositories you added through the command **"add a beta plugin for testing"**.

- You can track either:
  - the **latest** release, or
  - a **frozen** version.
- A frozen version means BRAT tracks one specific release tag for that repository.
- Click the **edit** button next to a plugin to change the tracked version and related settings.
- Each plugin row shows the version BRAT tracks and the version Obsidian has installed, for example **Tracked version: 1.2.0 · Installed: 1.2.0**. The installed version reads **not found** when no installed copy matches, or **unknown** when Obsidian cannot report it.
- Plugins that track the latest release receive beta versions (releases marked as pre-release on GitHub) by default. To skip those, turn on **Only use stable plugin releases** for all plugins, or set the **Release type** of a single plugin with its **edit** button.
- Set **Minimum release age (days)** to wait before BRAT installs a new release, for all plugins and themes or for a single one. The age counts from the last time the files of a release changed. If the newest release is too new, BRAT uses the newest one that is old enough. For themes, it waits until the last change to the theme file is old enough. That date comes from the commit, and whoever makes a commit can set its date.
- To test the next version of a plugin, set its **Release type** to **Betas until the next stable release**. It then gets every beta right away, without the minimum release age. Once a stable release follows a beta, BRAT installs it and switches the plugin to stable releases only.
- If you switch to stable releases while a newer beta is installed, BRAT keeps the beta until a newer stable release is available.
- Click the **pause** button next to a plugin to stop its updates for a while, for example when a new version is broken. While it is paused you can still allow single things: the check at startup, the update-all command, updating by hand (allowed by default) and notices.
- Click the red **X** button next to a plugin to remove it from BRAT tracking.
- In the sidebar of Obsidian's settings, a small β marks the plugins BRAT tracks. Plugins added with an older BRAT version get the mark at their next update check, or when you install a version again if they are pinned to one.
- BRAT remembers the plugin id each repository installs. If a later release uses another id, BRAT does not update the plugin and tells you. To install it anyway, use the **edit** button and confirm the new id.

### Beta theme list

Use this list to manage beta themes tracked by BRAT.

- Each theme row shows the version Obsidian has installed, for example **Installed: 1.2.0**. The installed version reads **not found** when no installed copy matches, or **unknown** when BRAT does not know the theme's name yet or its manifest declares no version. BRAT learns the names of themes you added with an older version at their next update check.
- Click the **pause** button next to a theme to stop its updates. You can still allow the check at startup or the update-all command.
- Click the red **X** button next to a theme to remove it from BRAT tracking.

> [!NOTE]
> Removing a plugin or theme from BRAT tracking does not uninstall it from your vault.
> Remove installed plugins from Settings > Community plugins and installed themes from Settings > Appearance.

### CSS snippet list

BRAT can install CSS snippets from GitHub and keep them up to date. A repository needs no special layout: each entry in the list is one `.css` file.

- To add a snippet, paste the link to its `.css` file. If you enter a repository instead, BRAT lists its `.css` files and you can tick the ones you want. Files that are added to the repository later are not installed automatically.
- Snippets come from the default branch, or from the branch in the link. Branch names that contain a `/` are not supported.
- If you change a snippet in your vault, BRAT does not overwrite it with updates.
- If you delete the file but keep the snippet in the list, BRAT installs it again at the next update check.
- Removing a snippet from the list keeps the file in your vault.
Contributions to BRAT itself are covered in [CONTRIBUTING.md](CONTRIBUTING.md).
