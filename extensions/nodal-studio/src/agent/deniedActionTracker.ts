/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

const STOP_AND_REPORT_MSG =
	'Do not retry this action or try alternative commands or workarounds. Stop and report plainly to the user what you could not do.';

const PACKAGE_INSTALL_RE = /^\s*(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b(.*)$/i;
const SHELL_DELETE_RE = /\b(?:rm|del|erase|unlink|rmdir|remove-item|ri)\b|fs\.(?:rmSync|unlinkSync|rm|unlink)\b/i;

function normalizePath(p: string): string {
	return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').trim().toLowerCase();
}

function normalizeCommand(cmd: string): string {
	return cmd.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function extractPackageInstallInfo(command: string): { isInstall: boolean; packages: string[] } {
	const segments = command.split(/&&|\|\||[;|\n]/);
	let isInstall = false;
	const packages: string[] = [];

	for (const seg of segments) {
		const m = PACKAGE_INSTALL_RE.exec(seg.trim());
		if (!m) {
			continue;
		}
		isInstall = true;
		const rest = (m[1] ?? '').trim();
		if (!rest) {
			continue;
		}
		const tokens = rest.split(/\s+/);
		for (const tok of tokens) {
			if (!tok || tok.startsWith('-')) {
				continue;
			}
			const cleaned = tok.replace(/^["']|["']$/g, '');
			if (!cleaned) {
				continue;
			}
			const atIdx = cleaned.startsWith('@') ? cleaned.indexOf('@', 1) : cleaned.indexOf('@');
			const pkgName = (atIdx > 0 ? cleaned.slice(0, atIdx) : cleaned).toLowerCase();
			if (pkgName && !packages.includes(pkgName)) {
				packages.push(pkgName);
			}
		}
	}

	return { isInstall, packages };
}

function commandDeletesPath(command: string, deniedRelPath: string, cwdRelPath?: string): boolean {
	if (!SHELL_DELETE_RE.test(command)) {
		return false;
	}
	const normCmd = command.replace(/\\/g, '/').toLowerCase();
	if (normCmd.includes(deniedRelPath)) {
		return true;
	}
	// Check parent folder wildcard or directory delete like "rm -rf app/about" or "rm -f app/*"
	const parentDir = deniedRelPath.includes('/') ? deniedRelPath.slice(0, deniedRelPath.lastIndexOf('/')) : '';
	const baseName = deniedRelPath.includes('/') ? deniedRelPath.slice(deniedRelPath.lastIndexOf('/') + 1) : deniedRelPath;
	if (parentDir && (normCmd.includes(`${parentDir}/*`) || normCmd.includes(`${parentDir} `) || normCmd.endsWith(parentDir))) {
		return true;
	}
	// If cwd is the parent directory of the denied file, matching basename catches "rm -f page.tsx" in cwd "app/about"
	if (cwdRelPath) {
		const normCwd = normalizePath(cwdRelPath);
		if (normCwd && normCwd === parentDir && baseName && normCmd.includes(baseName)) {
			return true;
		}
	}
	return false;
}

/**
 * Tracks actions denied by the user during a single agent run and blocks
 * the same action or obvious equivalents for the rest of the run without re-prompting.
 */
export class DeniedActionTracker {
	private readonly deniedCommands = new Set<string>();
	private readonly deniedDeletePaths = new Set<string>();
	private readonly deniedWritePaths = new Set<string>();
	private readonly deniedInstallPackages = new Set<string>();
	private deniedAnyInstall = false;

	public recordDeniedCommand(command: string): void {
		const norm = normalizeCommand(command);
		if (norm) {
			this.deniedCommands.add(norm);
		}
		const installInfo = extractPackageInstallInfo(command);
		if (installInfo.isInstall) {
			this.deniedAnyInstall = true;
			for (const pkg of installInfo.packages) {
				this.deniedInstallPackages.add(pkg);
			}
		}
	}

	public recordDeniedDelete(relPath: string): void {
		const norm = normalizePath(relPath);
		if (norm) {
			this.deniedDeletePaths.add(norm);
		}
	}

	public recordDeniedWrite(_kind: 'create' | 'edit', relPath: string): void {
		const norm = normalizePath(relPath);
		if (norm) {
			this.deniedWritePaths.add(norm);
		}
	}

	public checkCommandBlocked(command: string, cwdRelPath?: string): string | null {
		const norm = normalizeCommand(command);
		if (this.deniedCommands.has(norm)) {
			return `Blocked (previously denied): command "${command}" was already denied by the user in this run. ${STOP_AND_REPORT_MSG}`;
		}

		for (const deniedPath of this.deniedDeletePaths) {
			if (commandDeletesPath(command, deniedPath, cwdRelPath)) {
				return `Blocked (previously denied): shell command "${command}" attempts to delete "${deniedPath}", which was already denied by the user in this run. ${STOP_AND_REPORT_MSG}`;
			}
		}

		const installInfo = extractPackageInstallInfo(command);
		if (installInfo.isInstall) {
			for (const pkg of installInfo.packages) {
				if (this.deniedInstallPackages.has(pkg)) {
					return `Blocked (previously denied): installing package "${pkg}" via "${command}" was already denied by the user in this run. ${STOP_AND_REPORT_MSG}`;
				}
			}
			if (this.deniedAnyInstall && installInfo.packages.length === 0) {
				return `Blocked (previously denied): package install "${command}" is blocked because a package install was already denied by the user in this run. ${STOP_AND_REPORT_MSG}`;
			}
		}

		return null;
	}

	public checkDeleteBlocked(relPath: string): string | null {
		const norm = normalizePath(relPath);
		if (this.deniedDeletePaths.has(norm)) {
			return `Blocked (previously denied): deleting "${relPath}" was already denied by the user in this run. ${STOP_AND_REPORT_MSG}`;
		}
		return null;
	}

	public checkFileWriteBlocked(kind: 'create' | 'edit', relPath: string, contentOrReplacement?: string): string | null {
		const norm = normalizePath(relPath);
		if (this.deniedWritePaths.has(norm)) {
			return `Blocked (previously denied): ${kind === 'create' ? 'creating' : 'editing'} "${relPath}" was already denied by the user in this run. ${STOP_AND_REPORT_MSG}`;
		}
		if (norm === 'package.json' && this.deniedInstallPackages.size > 0 && contentOrReplacement) {
			const lower = contentOrReplacement.toLowerCase();
			for (const pkg of this.deniedInstallPackages) {
				if (lower.includes(`"${pkg}"`) || lower.includes(`'${pkg}'`)) {
					return `Blocked (previously denied): adding denied package "${pkg}" to package.json is not allowed after its install was denied by the user. ${STOP_AND_REPORT_MSG}`;
				}
			}
		}
		return null;
	}

	public static formatInitialDenial(actionDescription: string): string {
		return `${actionDescription} ${STOP_AND_REPORT_MSG}`;
	}
}
