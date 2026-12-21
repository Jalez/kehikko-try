# Written by `bun run behaviour:doc` from behaviour/space-worktree.behaviour.test.tsx. Do not edit: change a scenario and write it again.

Feature: Trying a picked change or the space’s own worktree
  With no pull or merge request picked, Try it shows the app as the space’s own worktree has it, run where it is, on scratch data and a port of its own.
  At Root, and in a space that has no worktree, that is the project folder. One plain line says which.

  @UC-TRY-1
  Scenario: Trying a picked pull request leaves both local copies alone
    Given pull request #7 changes the app to say “preview”
    When I show Try it in Auth with #7 picked and press Try
    Then the running app answers “preview” from #7
    And the project still says “main” and the space’s worktree still says “auth”

  @UC-TRY-2
  Scenario Outline: Showing Try it with nothing picked starts the app from <where>
    Given a project whose space Auth has its own worktree on branch space/auth, and whose space Billing has none
    When I show Try it in <space> with nothing picked
    Then the app runs, and answers as <where> has it
    And Try it says “<line>”
    And nothing was written in the project folder

    Examples:
      | space   | where                | line                                                         | answers |
      | Auth    | the space’s worktree | This space’s worktree, branch space/auth                     | auth    |
      | Billing | the project folder   | The project folder, branch main (this space has no worktree) | main    |
      | Root    | the project folder   | The project folder, branch main                              | main    |

  @UC-TRY-2
  Scenario: A change in the worktree reaches the running app
    Given Try it runs the app from the Auth space’s worktree
    When I change a file in the worktree without committing it
    Then the running app answers with the change, without a restart

  @UC-TRY-2
  Scenario: Picking a pull request offers it, and clearing the pick goes back to the space’s worktree
    Given Try it runs the app from the Auth space’s worktree
    When I pick pull request #7
    Then Try would try #7, and nothing starts until I press it
    When I stop it, then clear the pick
    Then the app runs from the space’s worktree again

  @UC-TRY-2
  Scenario: The start my showing makes is mine
    Given Kehikot hands Try it a pass for my showing of it
    When I show Try it in Auth with nothing picked
    Then it starts with that pass, so its lease is counted as mine
    And the pass is spent: a start after it carries none

  @UC-TRY-2
  Scenario: A Stop holds until I show Try it again
    Given Try it runs the app from the Auth space’s worktree
    When I press Stop
    Then it stays stopped while Try it is shown
    When I leave Try it and show it again
    Then the app runs from the space’s worktree again
