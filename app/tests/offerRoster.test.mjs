import { test } from "node:test";
import assert from "node:assert/strict";
import { offerRoster, offerDate } from "../src/data/offerRoster.ts";

test("the offer register prefers open offers and keeps each candidate in one row", () => {
  const { entries } = offerRoster([
    { id: "a", stage: "Hired" },
    { id: "b", stage: "Interview" },
    { id: "c", stage: "Offer" },
    { id: "d", stage: "Archived" },
    { id: "e", stage: "Offer" },
  ], [], [
    { kind: "offer", candidateId: "a", status: "Sent", salary: 900000 },
    { kind: "offer", candidateId: "c", status: "Approved", salary: 1050000 },
    { kind: "scorecard", candidateId: "c" },
  ]);
  assert.deepEqual(entries.map((row) => [row.person.id, row.status, row.terms?.salary]), [
    ["c", "Approved", 1050000],
    ["e", "Draft", undefined],
    ["a", "Accepted", 900000],
  ]);
});

test("two postings with the same title have independent salary bands and vacancies", () => {
  const jobs = [
    { id: "one", title: "Designer", department: "Marketing", salaryMax: 1200000 },
    { id: "two", title: "Designer", department: "Product", salaryMax: 1800000 },
    { id: "old", title: "Engineer", isActive: false },
    { id: "three", title: "Writer", department: "Marketing" },
  ];
  const { entries, vacancies } = offerRoster([
    { id: "a", stage: "Offer", role: "Designer", jobId: "two" },
    { id: "b", stage: "Hired", role: "Writer" },
  ], jobs, []);
  assert.equal(entries[0].department, "Product");
  assert.equal(entries[0].job.salaryMax, 1800000);
  assert.equal(entries[1].job.id, "three");
  assert.deepEqual(vacancies.map((job) => job.id), ["one"]);
});

test("start dates keep the selected calendar day and handle incomplete terms", () => {
  assert.equal(offerDate("2027-01-10"), "10 Jan 2027");
  assert.equal(offerDate(null), "Not set");
  assert.equal(offerDate("invalid"), "Not set");
});
