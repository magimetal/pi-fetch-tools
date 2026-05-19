interface ActivityEntry {
	id: string;
	type: "api" | "fetch";
	startTime: number;
	endTime?: number;
	query?: string;
	url?: string;
	status: number | null;
	error?: string;
}

class ActivityMonitor {
	private entries: ActivityEntry[] = [];
	private nextId = 1;

	logStart(
		partial: Omit<ActivityEntry, "id" | "startTime" | "status">,
	): string {
		const id = `act-${this.nextId++}`;
		this.entries.push({
			...partial,
			id,
			startTime: Date.now(),
			status: null,
		});
		if (this.entries.length > 50) {
			this.entries.shift();
		}
		return id;
	}

	logComplete(id: string, status: number): void {
		const entry = this.entries.find((candidate) => candidate.id === id);
		if (!entry) return;
		entry.endTime = Date.now();
		entry.status = status;
	}

	logError(id: string, error: string): void {
		const entry = this.entries.find((candidate) => candidate.id === id);
		if (!entry) return;
		entry.endTime = Date.now();
		entry.error = error;
	}

	clear(): void {
		this.entries = [];
	}
}

export const activityMonitor = new ActivityMonitor();
