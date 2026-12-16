# Jus'STUDY
A study focused [YSWS](https://ysws.hackclub.com/)

![Jus'Study Landing Page Screenshot](media/landing-screenshot.png)


## Service architecure
![Jus'Study Service Architecture Flow Diagram](media/service_architecture.png)

## How it works
### Project phases/flow
1. A user registers a project (software/hardware/...)
(linked hackatime projects are used to track the time)

2. user "ships"/submits project for review
**Ship starts here**
    - approved if a project is functional and adheres to the rules of submission -> project gets bumped into "voting phase"
    - on rejection users can resubmit with changes -> **Ship fails**
3. Voting
    - A user is presented with 4 projects (a voting round). Each project can be given a score from 0 to 20. The sum of all scores is fixed each round
    - ranking is done using the [Weng-Ling Baysian Ranking Algorithm](https://www.csie.ntu.edu.tw/~cjlin/papers/online_ranking/online_journal.pdf).
    - once the certainty increases to a certain threshold the project gets passed into the next phase 
4. Fraud review
    - projects are reviewed externally to ensure everyone has actual done the work they claim
5. Pre-Payout (users have to vote themselves to unlock their payouts)
6. Reship...

### Rate limiting
This project uses 2 fixed windows per user/ip.
Users have one short window (to prevent bursts) and a
long window.
The long window (by default) is 1h long and allows 940 requests (i.e. 16 requests/min on average).
The short window (by default) is 60s long and allows 60 requests (i.e. 60 requests/min on average). This ways we regulate how big bursts can be.
For unauthenticated users the windows are IP-based instead of userId based and drastically lower.

### Time tracking
We use [Hackatime](https://hackatime.hackclub.com) to track the raw coding time for each project. \\
As reviewers should have the ability to subtract hours, if they deem them inflated, there was a need for seperate time keeping.
There are "time entries" now. 
![Jus'Study time summation](media/timeentries_sum.png)
"Hackatime tracked time" or raw time is used as a timestamp for each entry. All entries also have a duration. This is the
time that was logged or subtracted with the entry.
![Jus'Study Ship Timeline for Tracked Time](media/counted_time_ships.png)
The devlogs preceding ship creation (and succeeding the previous ship; if there is any) get summed. As time deflation happens during the review process **after** a project is shipped, time entries that deflate time are only counted **after** the ship creation.




## Setup
see [SETUP.md](./SETUP.md)

## Acknowledgments
This is built upon the [bhvr](https://bhvr.dev) stack. <br/>
It intern is built upon [bun](https://bun.sh), [hono](https://hono.dev), [vite](https://vitejs.dev) and [react](https://react.dev).
The project also uses [drizzle](https://orm.drizzle.team/) as an orm and [better-auth](https://better-auth.com/) together with hackclub-auth to provide auth.
For now this project also uses [openskill's ranking implementation](https://github.com/philihp/openskill.js). <br/>
I have been asked to use the [Hackclub CDN](https://cdn.hackclub.com). Therefore I don't take responsibility for files taking longer to load now than with [spaces](https://github.com/vividsystem/spaces).

## AI Disclosure
This project is not vibe-coded. However I decided to make a part of the review-panel's UI using AI.

## LICENSE
To see how this project is licensed see [LICENSE](,/LICENSE).
The license extends to all the code but not to the image of the staff signatures.
