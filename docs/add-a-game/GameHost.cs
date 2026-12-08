// TEMPLATE -- the Unity side. Copy into Assets/Scripts/ and rename.
// The web page calls OnCommand(json) through SendMessage("GameHost", ...);
// the game answers with Bridge.Post(json) (Bridge.cs + PiBridge.jslib).

using UnityEngine;

public class GameHost : MonoBehaviour
{
    // Created before the first scene so the page always has someone to talk to.
    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
    static void Boot()
    {
        var go = new GameObject("GameHost"); // must match the name in index.html
        DontDestroyOnLoad(go);
        go.AddComponent<GameHost>();
    }

    [System.Serializable]
    public class Command
    {
        public string type;
        public string[] names;
        public int seat;
        public string id;
    }

    void Start()
    {
        // Tells the stage the build is up; it then sends anything it queued.
        Bridge.Post("{\"type\":\"xx:ready\"}");
    }

    public void OnCommand(string json)
    {
        Command c;
        try { c = JsonUtility.FromJson<Command>(json); }
        catch { return; }
        switch (c.type)
        {
            case "xx:players": /* set up seats from c.names */ break;
            case "xx:press":   /* player c.seat pressed button c.id */ break;
        }
    }

    // Call when the round ends. The stage shows results and scores the party.
    public void ReportOver(int winnerSeat)
    {
        Bridge.Post("{\"type\":\"xx:over\",\"winner\":" + winnerSeat + "}");
    }
}
