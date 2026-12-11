export class SlotTaken extends Error {
  constructor(message = "that slot was taken") {
    super(message);
    this.name = "SlotTaken";
  }
}

export class HoldExpired extends Error {
  constructor(message = "the hold expired") {
    super(message);
    this.name = "HoldExpired";
  }
}

export class BackendError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "BackendError";
    this.status = status;
  }
}
